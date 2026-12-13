'use client';

import { errorMessage } from '@/lib/api';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GripVertical, Loader2, Plus, Trash2, X } from 'lucide-react';
import { Modal, ModalBody } from '../ui/modal';
import { cn } from '../../lib/utils';
import {
  CUSTOM_FIELD_TYPES,
  CHOICE_TYPES,
  FIELD_TYPE_HINTS,
  FIELD_TYPE_LABELS,
  slugifyFieldKey,
  type CustomFieldDefinition,
  type CustomFieldOption,
  type CustomFieldType,
} from '../../lib/custom-fields';

const inputCls =
  'block w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm ' +
  'text-ink placeholder:text-ink-4 outline-none transition ' +
  'focus:border-brand focus:ring-1 focus:ring-brand/30';

export interface CustomFieldDraft {
  label: string;
  key: string;
  type: CustomFieldType;
  options: CustomFieldOption[];
  required: boolean;
  placeholder: string;
  helpText: string;
  currency: string;
}

export function draftFrom(definition: CustomFieldDefinition | null): CustomFieldDraft {
  return {
    label: definition?.label ?? '',
    key: definition?.key ?? '',
    type: definition?.type ?? 'TEXT',
    options: definition?.options ?? [],
    required: definition?.required ?? false,
    placeholder: definition?.placeholder ?? '',
    helpText: definition?.helpText ?? '',
    currency: definition?.currency ?? 'USD',
  };
}

function OptionRows({
  options,
  onChange,
}: {
  options: CustomFieldOption[];
  onChange: (options: CustomFieldOption[]) => void;
}) {
  const { t } = useTranslation('settings');
  const update = (index: number, patch: Partial<CustomFieldOption>) =>
    onChange(options.map((option, i) => (i === index ? { ...option, ...patch } : option)));

  return (
    <div className="space-y-2">
      {options.map((option, index) => (
        <div key={index} className="flex items-center gap-2">
          <input
            value={option.label}
            placeholder={t('customFields.editor.optionPlaceholder')}
            onChange={(event) => {
              // The stored value tracks the label until someone edits it directly,
              // so a fresh option never saves with an empty value.
              const label = event.target.value;
              const valueTracksLabel = !option.value || option.value === slugifyFieldKey(option.label);
              update(index, { label, ...(valueTracksLabel ? { value: slugifyFieldKey(label) || label } : {}) });
            }}
            className={cn(inputCls, 'flex-1')}
          />
          <input
            type="color"
            value={option.color ?? '#25D366'}
            onChange={(event) => update(index, { color: event.target.value })}
            className="h-9 w-9 shrink-0 cursor-pointer rounded-lg border border-line bg-transparent p-0.5"
            aria-label={t('customFields.editor.optionColour')}
          />
          <button
            type="button"
            onClick={() => onChange(options.filter((_, i) => i !== index))}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-3 hover:bg-red-500/10 hover:text-red-400"
            aria-label={t('customFields.editor.removeOption')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...options, { value: '', label: '', color: '#25D366' }])}
        className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-line-strong px-3 py-1.5 text-xs font-medium text-ink-3 hover:border-brand/50 hover:text-brand"
      >
        <Plus className="h-3.5 w-3.5" />
        {t('customFields.editor.addOption')}
      </button>
    </div>
  );
}

export default function CustomFieldEditor({
  definition,
  onSave,
  onCancel,
}: {
  /** null → creating a new field. */
  definition: CustomFieldDefinition | null;
  onSave: (draft: CustomFieldDraft) => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useTranslation('settings');
  const isEdit = Boolean(definition);
  const [draft, setDraft] = useState<CustomFieldDraft>(draftFrom(definition));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // The key is derived from the label while creating, and frozen afterwards:
  // every stored value on every contact is addressed by it.
  const derivedKey = isEdit ? draft.key : slugifyFieldKey(draft.label);
  const needsOptions = CHOICE_TYPES.has(draft.type);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    if (!draft.label.trim()) return setError(t('customFields.editor.errName'));
    if (!derivedKey) return setError(t('customFields.editor.errKey'));
    if (needsOptions && draft.options.filter((option) => option.label.trim()).length === 0) {
      return setError(t('customFields.editor.errOptions', { type: t(`customFields.types.${draft.type}`, { defaultValue: FIELD_TYPE_LABELS[draft.type] }) }));
    }

    try {
      setSaving(true);
      await onSave({
        ...draft,
        key: derivedKey,
        options: draft.options
          .filter((option) => option.label.trim())
          .map((option) => ({ ...option, value: option.value || slugifyFieldKey(option.label) })),
      });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onCancel}
      size="lg"
    >
      <ModalBody className="pt-5 sm:pt-6">
      <h3 className="mb-4 text-lg font-medium text-ink">
        {isEdit ? t('customFields.editor.editTitle') : t('customFields.editor.newTitle')}
      </h3>

      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-ink-2">{t('customFields.editor.name')}</label>
          <input
            autoFocus
            value={draft.label}
            onChange={(event) => setDraft({ ...draft, label: event.target.value })}
            placeholder={t('customFields.editor.namePlaceholder')}
            className={cn(inputCls, 'mt-1')}
          />
          {derivedKey && (
            <p className="mt-1 text-xs text-ink-3">
              {t('customFields.editor.token')} <code className="font-mono text-brand">{`{{${derivedKey}}}`}</code>
              {isEdit && ` · ${t('customFields.editor.locked')}`}
            </p>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium text-ink-2">{t('customFields.editor.type')}</label>
          <select
            value={draft.type}
            onChange={(event) => setDraft({ ...draft, type: event.target.value as CustomFieldType })}
            className={cn(inputCls, 'mt-1')}
          >
            {CUSTOM_FIELD_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`customFields.types.${type}`, { defaultValue: FIELD_TYPE_LABELS[type] })}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-ink-3">{t(`customFields.hints.${draft.type}`, { defaultValue: FIELD_TYPE_HINTS[draft.type] })}</p>
        </div>

        {needsOptions && (
          <div>
            <label className="mb-2 block text-sm font-medium text-ink-2">{t('customFields.editor.options')}</label>
            <OptionRows options={draft.options} onChange={(options) => setDraft({ ...draft, options })} />
          </div>
        )}

        {draft.type === 'CURRENCY' && (
          <div>
            <label className="block text-sm font-medium text-ink-2">{t('customFields.editor.currency')}</label>
            <input
              value={draft.currency}
              onChange={(event) => setDraft({ ...draft, currency: event.target.value.toUpperCase().slice(0, 3) })}
              placeholder="USD"
              maxLength={3}
              className={cn(inputCls, 'mt-1 uppercase')}
            />
            <p className="mt-1 text-xs text-ink-3">{t('customFields.editor.currencyHint')}</p>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-sm font-medium text-ink-2">{t('customFields.editor.placeholder')}</label>
            <input
              value={draft.placeholder}
              onChange={(event) => setDraft({ ...draft, placeholder: event.target.value })}
              className={cn(inputCls, 'mt-1')}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-ink-2">{t('customFields.editor.helpText')}</label>
            <input
              value={draft.helpText}
              onChange={(event) => setDraft({ ...draft, helpText: event.target.value })}
              className={cn(inputCls, 'mt-1')}
            />
          </div>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2.5">
          <input
            type="checkbox"
            checked={draft.required}
            onChange={(event) => setDraft({ ...draft, required: event.target.checked })}
            className="h-4 w-4 rounded border-line-strong text-brand focus:ring-brand"
          />
          <span className="text-sm text-ink-2">{t('customFields.editor.requiredLabel')}</span>
        </label>

        {error && (
          <p className="rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-400">{error}</p>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onCancel}
            className="btn btn-secondary"
          >
            {t('common:actions.cancel')}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="btn btn-primary inline-flex disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {isEdit ? t('customFields.editor.save') : t('customFields.editor.create')}
          </button>
        </div>
      </form>
      </ModalBody>
    </Modal>
  );
}

/** Confirm dialog for deletion — values are kept unless the user opts to purge. */
export function DeleteFieldDialog({
  definition,
  onConfirm,
  onCancel,
}: {
  definition: CustomFieldDefinition;
  onConfirm: (purgeValues: boolean) => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useTranslation('settings');
  const [purge, setPurge] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <Modal
      open
      onClose={onCancel}
      size="md"
    >
      <ModalBody className="pt-5 sm:pt-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-500/10 text-red-400">
          <Trash2 className="h-5 w-5" />
        </div>
        <div>
          <h3 className="text-lg font-medium text-ink">{t('customFields.editor.deleteTitle', { name: definition.label })}</h3>
          <p className="mt-1 text-sm text-ink-3">
            {t('customFields.editor.deleteBody')}
          </p>
        </div>
      </div>

      <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-xl border border-red-400/20 bg-red-400/5 p-3">
        <input
          type="checkbox"
          checked={purge}
          onChange={(event) => setPurge(event.target.checked)}
          className="mt-0.5 h-4 w-4 rounded border-line-strong text-red-500 focus:ring-red-500"
        />
        <span className="text-xs text-red-600 dark:text-red-300">
          {t('customFields.editor.purge')}
        </span>
      </label>

      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="btn btn-secondary"
        >
          {t('common:actions.cancel')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try { await onConfirm(purge); } finally { setBusy(false); }
          }}
          className="btn bg-red-600 text-white hover:bg-red-700 inline-flex disabled:opacity-50"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {t('customFields.editor.deleteConfirm')}
        </button>
      </div>
      </ModalBody>
    </Modal>
  );
}

/** Drag handle used by the reorderable list on the settings page. */
export function DragHandle({ className }: { className?: string }) {
  return <GripVertical className={cn('h-4 w-4 cursor-grab text-ink-3 active:cursor-grabbing', className)} />;
}
