import { detectMapping, type ImportTarget } from '../contacts/import.service';

/**
 * Turning whatever a source sends into contact fields.
 *
 * Sources send very different shapes: a sheet row is flat, Zapier sends nested
 * JSON, Meta sends `field_data: [{ name, values: [] }]`. Everything is first
 * flattened to `{ "path.to.field": "value" }`, then a mapping
 * (`{ incomingKey: targetId }`) picks what goes where. Targets are the same ones
 * the contact importer accepts, plus the integration-only ones below.
 */

/** Targets that exist only for integrations. city/campaign become custom fields. */
export const EXTRA_TARGETS: ImportTarget[] = [
  { id: 'city', label: 'City', type: 'TEXT', required: false, aliases: ['city', 'town', 'المدينة', 'مدينة', 'المنطقة'] },
  {
    id: 'campaign',
    label: 'Campaign',
    type: 'TEXT',
    required: false,
    aliases: ['campaign', 'campaign name', 'utm campaign', 'الحملة', 'اسم الحملة', 'حملة'],
  },
  {
    id: 'consent',
    label: 'Consent',
    type: 'BOOLEAN',
    required: false,
    aliases: ['consent', 'opt in', 'optin', 'agree', 'agreed', 'accept marketing', 'موافقة', 'الموافقة', 'اوافق'],
  },
];

/** Custom fields created on first use so city/campaign have somewhere to live. */
export const AUTO_CUSTOM_FIELDS: Record<string, { label: string }> = {
  city: { label: 'المدينة' },
  campaign: { label: 'الحملة' },
};

export type FlatPayload = Record<string, string>;

function scalar(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString();
  return null;
}

/**
 * Flatten any JSON payload. Meta/Google-style `[{ name|column_id, values|string_value }]`
 * arrays are unfolded into `name: value`, which is what a person recognises.
 */
export function flattenPayload(payload: unknown, prefix = '', out: FlatPayload = {}, depth = 0): FlatPayload {
  if (depth > 6) return out;
  const direct = scalar(payload);
  if (direct !== null) {
    if (prefix) out[prefix] = direct;
    return out;
  }
  if (Array.isArray(payload)) {
    const named = payload.every(
      (item) => item && typeof item === 'object' && ('name' in item || 'column_id' in item),
    );
    if (named && payload.length) {
      for (const item of payload as Array<Record<string, unknown>>) {
        const key = String(item.name ?? item.column_name ?? item.column_id ?? '').trim();
        if (!key) continue;
        const raw = item.values ?? item.value ?? item.string_value;
        const value = Array.isArray(raw) ? raw.map(scalar).filter(Boolean).join(', ') : scalar(raw);
        if (value) out[prefix ? `${prefix}.${key}` : key] = value;
      }
      return out;
    }
    const joined = payload.map(scalar).filter((v): v is string => Boolean(v));
    if (joined.length === payload.length && prefix) out[prefix] = joined.join(', ');
    else payload.forEach((item, i) => flattenPayload(item, prefix ? `${prefix}.${i}` : String(i), out, depth + 1));
    return out;
  }
  if (payload && typeof payload === 'object') {
    for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
      flattenPayload(value, prefix ? `${prefix}.${key}` : key, out, depth + 1);
    }
  }
  return out;
}

/** The last path segment is what a header looks like ("data.phone_number" → "phone_number"). */
function headerOf(key: string): string {
  const parts = key.split('.');
  const last = parts[parts.length - 1];
  return /^\d+$/.test(last) && parts.length > 1 ? parts[parts.length - 2] : last;
}

/** Best-guess mapping for a set of incoming keys. Each target is used at most once. */
export function autoMap(keys: string[], targets: ImportTarget[]): Record<string, string> {
  const all = [...targets, ...EXTRA_TARGETS.filter((extra) => !targets.some((t) => t.id === extra.id))];
  const byIndex = detectMapping(keys.map(headerOf), all);
  const mapping: Record<string, string> = {};
  for (const [index, target] of Object.entries(byIndex)) mapping[keys[Number(index)]] = target;
  return mapping;
}

/** Apply a mapping. Unmapped keys are ignored here; the raw payload is kept on the event. */
export function applyMapping(flat: FlatPayload, mapping: Record<string, string>): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, target] of Object.entries(mapping)) {
    if (!target || target === 'ignore') continue;
    const value = flat[key];
    if (value == null || value === '') continue;
    // Two columns onto one target (e.g. two "notes"): keep both.
    values[target] = values[target] ? `${values[target]}, ${value}` : value;
  }
  return values;
}

const YES = new Set(['yes', 'y', 'true', '1', 'on', 'agree', 'agreed', 'accept', 'accepted', 'checked', 'نعم', 'موافق', 'اوافق', 'أوافق', 'موافقة']);

/** Consent must be a clear yes. Anything else (blank, "no", "maybe") is not consent. */
export function isConsentYes(value: string | undefined | null): boolean {
  if (!value) return false;
  return YES.has(value.trim().toLowerCase());
}

/** UTM and ad context worth keeping on the contact when no campaign was mapped. */
export function campaignFromPayload(flat: FlatPayload): string | null {
  for (const [key, value] of Object.entries(flat)) {
    const h = headerOf(key).toLowerCase();
    if ((h === 'utm_campaign' || h === 'campaign_name' || h === 'campaign') && value) return value;
  }
  return null;
}
