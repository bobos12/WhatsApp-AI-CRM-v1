/**
 * Every integration problem a person can see, as a stable code plus wording in
 * both languages. Rows store only the code; the screen picks the language. Raw
 * provider errors never reach the UI: they go to the logs.
 */
export const INTEGRATION_MESSAGES = {
  // ── Lead-level (IngestEvent.reasonCode) ──
  PHONE_MISSING: { ar: 'لا يوجد رقم جوال في هذا العميل', en: 'This lead has no phone number' },
  PHONE_INVALID: { ar: 'رقم الجوال غير صحيح', en: 'The phone number is not valid' },
  NO_CONSENT: { ar: 'لم يوافق العميل على التواصل', en: 'The lead did not agree to be contacted' },
  FIELD_INVALID: { ar: 'بعض الحقول غير صالحة', en: 'Some fields are not valid' },
  SOURCE_DISCONNECTED: { ar: 'المصدر مفصول', en: 'This source is disconnected' },
  PROCESSING_FAILED: { ar: 'تعذّرت إضافة العميل، سنحاول مجدداً', en: 'Could not add the lead, we will retry' },

  // ── Source-level (IntegrationSource.lastErrorCode / IntegrationLog.code) ──
  CONNECTED: { ar: 'تم الربط', en: 'Connected' },
  DISCONNECTED: { ar: 'تم فصل المصدر', en: 'Source disconnected' },
  RECONNECTED: { ar: 'تمت إعادة الربط', en: 'Reconnected' },
  SETTINGS_UPDATED: { ar: 'تم تحديث الإعدادات', en: 'Settings updated' },
  TOKEN_EXPIRED: { ar: 'انتهت صلاحية الربط، أعد الربط', en: 'The connection expired. Reconnect it' },
  FILE_NOT_SHARED: { ar: 'الملف لم يعد مشاركاً', en: 'The file is no longer shared' },
  FILE_NOT_FOUND: { ar: 'الملف أو الورقة لم تعد موجودة', en: 'The file or sheet no longer exists' },
  HEADERS_CHANGED: { ar: 'تغيّرت أعمدة الورقة، راجع المطابقة', en: 'The sheet columns changed. Review the mapping' },
  RATE_LIMITED: { ar: 'المزوّد طلب التمهّل، سنعيد المحاولة', en: 'The provider asked us to slow down. We will retry' },
  PROVIDER_ERROR: { ar: 'خطأ مؤقت لدى المزوّد', en: 'Temporary error at the provider' },
  BAD_SECRET: { ar: 'وصل طلب بمفتاح غير صحيح', en: 'A request arrived with a wrong secret' },
  WRITTEN_BY_NEON: { ar: 'صف أضافه Neon', en: 'Row added by Neon' },

  // ── Automation steps (AutomationRun.errorCode / log codes) ──
  TEMPLATE_MISSING: { ar: 'القالب محذوف، اختر قالباً آخر', en: 'The template was deleted. Choose another' },
  TEMPLATE_PENDING: { ar: 'بانتظار موافقة Meta على القالب، سيُرسل بعدها', en: 'Waiting for Meta to approve the template, it will send after' },
  TEMPLATE_REJECTED: { ar: 'رفضت Meta القالب أو أوقفته', en: 'Meta rejected or paused the template' },
  TEMPLATE_VALUE_MISSING: { ar: 'خانة في القالب بلا قيمة، أضف قيمة بديلة', en: 'A template blank has no value. Add a fallback' },
  OPTED_OUT: { ar: 'العميل طلب إيقاف الرسائل', en: 'The contact asked to stop messages' },
  ALREADY_SENT: { ar: 'استلم العميل نفس القالب خلال 24 ساعة', en: 'The contact got this template in the last 24 hours' },
  WHATSAPP_NOT_CONNECTED: { ar: 'واتساب غير مربوط، سنحاول لاحقاً', en: 'WhatsApp is not connected. We will try later' },
  CHANNEL_RESTRICTED: { ar: 'Meta قيّدت الرقم مؤقتاً، سنكمل بعد رفع القيد', en: 'Meta restricted the number. We will continue after' },
  LIMIT_REACHED: { ar: 'وصلت حد الرسائل اليومي، سنكمل لاحقاً', en: 'Daily message limit reached. We will continue later' },
  NOT_ON_WHATSAPP: { ar: 'الرقم لا يستخدم واتساب', en: 'This number is not on WhatsApp' },
  SEND_FAILED: { ar: 'تعذّر الإرسال', en: 'Could not send' },
  SEND_UNCERTAIN: { ar: 'انقطع الإرسال، لم نُعِده كي لا تتكرر الرسالة', en: 'Sending was interrupted. Not resent to avoid a duplicate' },
  AI_OFF: { ar: 'المساعد الذكي متوقف من إعداداته', en: 'The AI agent is switched off in its settings' },
  ALREADY_ASSIGNED: { ar: 'المحادثة مُسندة مسبقاً', en: 'Already assigned' },
  NO_AGENTS: { ar: 'لا يوجد أعضاء متاحون', en: 'No team members available' },
  USER_GONE: { ar: 'المستخدم لم يعد موجوداً', en: 'That user no longer exists' },
  TEAM_GONE: { ar: 'الفريق لم يعد موجوداً', en: 'That team no longer exists' },
  ALREADY_TAGGED: { ar: 'الوسم موجود مسبقاً', en: 'Already has this tag' },
  ALREADY_IN_STATUS: { ar: 'الحالة نفسها مسبقاً', en: 'Already in this status' },
  NO_SHEET: { ar: 'العميل لم يأتِ من ورقة Google', en: 'This lead did not come from a Google sheet' },
  SAME_SHEET: { ar: 'العميل من نفس الورقة', en: 'The lead came from the same sheet' },
  CONTACT_GONE: { ar: 'جهة الاتصال محذوفة', en: 'The contact was deleted' },
  CUSTOMER_REPLIED: { ar: 'توقفت لأن العميل ردّ', en: 'Stopped because the customer replied' },
  AUTOMATION_OFF: { ar: 'الأتمتة متوقفة', en: 'The automation is off' },
} as const;

export type IntegrationCode = keyof typeof INTEGRATION_MESSAGES;

export function describeCode(code: string | null | undefined, lang: 'ar' | 'en' = 'ar'): string | null {
  if (!code) return null;
  const entry = (INTEGRATION_MESSAGES as Record<string, { ar: string; en: string }>)[code];
  return entry ? entry[lang] : code;
}
