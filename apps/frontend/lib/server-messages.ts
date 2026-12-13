import i18n from './i18n';

/**
 * The backend answers in English. Every message a person can meet maps to a
 * key under `errors:server.*`, so it reads in their own language. Anything not
 * listed (internal or new messages) falls back, outside English, to a sentence
 * chosen by the HTTP status (`errors:status.*`) — never raw English text.
 */
type Rule = [RegExp, string, string[]?];

const RULES: Rule[] = [
  // Not found
  [/^Broadcast not found$/, 'broadcastNotFound'],
  [/^Conversation not found$/, 'conversationNotFound'],
  [/^Conversation or contact not found$/, 'convOrContactNotFound'],
  [/^Template not found$/, 'templateNotFound'],
  [/^Tenant not found$/, 'tenantNotFound'],
  [/^User not found$/, 'userNotFound'],
  [/^Contact not found$/, 'contactNotFound'],
  [/^Custom field not found\.?$/, 'customFieldNotFound'],
  [/^Saved reply not found$/, 'savedReplyNotFound'],
  [/^Team not found$/, 'teamNotFound'],
  [/^Flow not found$/, 'flowNotFound'],
  [/^Not found$/, 'notFound'],

  // Session and permissions
  [/^(Access token (is )?required|Invalid token|Unauthorized|Invalid refresh token|Refresh token required|Authentication required)$/, 'sessionEnded'],
  [/^(Forbidden|Insufficient permissions|Admin access required|Platform owner access required)$/, 'forbidden'],
  [/^Invalid credentials$/, 'invalidCredentials'],
  [/^Login failed$/, 'loginFailed'],
  [/^Logout failed$/, 'logoutFailed'],
  [/^Too many (authentication|login) attempts\..*$/, 'tooManyAttempts'],
  [/^Too many requests\..*$/, 'tooManyRequests'],
  [/^This account is suspended\..*$/, 'suspended'],
  [/^Public registration is disabled\..*$/, 'registrationDisabled'],
  [/^(Email verification|Password reset|Password reset request) is not implemented yet$/, 'notAvailable'],

  // Accounts, users, teams
  [/^Email already in use$/, 'emailInUse'],
  [/^Invalid role$/, 'invalidRole'],
  [/^Team name is required$/, 'teamNameRequired'],
  [/^Name, email, and password are required$/, 'nameEmailPasswordRequired'],
  [/^Current password and new password are required$/, 'passwordsRequired'],
  [/^Current password is incorrect$/, 'currentPasswordWrong'],
  [/^New password must be at least 8 characters$/, 'passwordTooShort'],
  [/^New password must be different from current password$/, 'passwordSame'],
  [/^Password change failed$/, 'passwordChangeFailed'],
  [/^You cannot delete your own account$/, 'cannotDeleteSelf'],
  [/^The developer super-account cannot be added to a team\.$/, 'devAccountTeam'],
  [/^The developer super-account cannot be deleted\.$/, 'devAccountDelete'],
  [/^The developer super-account cannot be demoted\.$/, 'devAccountDemote'],
  [/^This account is protected and cannot be added to a team\.$/, 'protectedTeam'],
  [/^This account is protected and cannot be changed by another administrator\.$/, 'protectedChange'],

  // Clients (operator console)
  [/^A tenant name is required$/, 'tenantNameRequired'],
  [/^Could not create tenant: that email is already in use$/, 'tenantEmailInUse'],
  [/^Could not create tenant: (.+)$/, 'tenantCreateFailed', ['reason']],
  [/^Could not fully delete tenant: (.+)$/, 'tenantDeleteFailed', ['reason']],
  [/^Tenant has no owner to impersonate$/, 'noOwner'],
  [/^That handle is already used by another client$/, 'handleTaken'],
  [/^The handle may only use lowercase letters, numbers and dashes$/, 'handleFormat'],
  [/^ownerPassword is required when ownerEmail is set$/, 'ownerPasswordRequired'],

  // Contacts, fields, tags, notes
  [/^Invalid phone number$/, 'invalidPhone'],
  [/^This is not a valid phone number for the chosen country\..*$/, 'phoneInvalidCountry'],
  [/^Choose the country for this number.*$/, 'chooseCountry'],
  [/^A phone number or contact is required$/, 'phoneOrContactRequired'],
  [/^phone is required$/, 'phoneRequired'],
  [/^name is required$/, 'nameRequired'],
  [/^Label is required\.$/, 'labelRequired'],
  [/^Tag name already exists$/, 'tagExists'],
  [/^Note body is required$/, 'noteRequired'],
  [/^Shortcut and message are required$/, 'shortcutRequired'],
  [/^Search query is required$/, 'searchRequired'],
  [/^(.+) fields need at least one option\.$/, 'fieldNeedsOptions', ['field']],
  [/^(.+) must be (\d+) characters or fewer\.$/, 'fieldTooLong', ['field', 'max']],
  [/^(.+) must be a valid date( \(YYYY-MM-DD\))?\.$/, 'fieldDate', ['field']],
  [/^(.+) must be a valid URL\.$/, 'fieldUrl', ['field']],
  [/^(.+) must be a valid email address\.$/, 'fieldEmail', ['field']],
  [/^(.+) must be a valid phone number\.$/, 'fieldPhone', ['field']],
  [/^(.+) must be yes or no\.$/, 'fieldYesNo', ['field']],
  [/^(.+) must be a number\.$/, 'fieldNumber', ['field']],
  [/^(.+) is required\.$/, 'fieldRequired', ['field']],
  [/^(Missing required fields|Validation failed)$/, 'missingFields'],

  // Messages and chats
  [/^(message is required|Message is required|Message cannot be empty|Message text is empty)$/, 'messageRequired'],
  [/^Select between 1 and (\d+) chats\.$/, 'selectChats', ['max']],
  [/^Maximum (\d+) recipients per send.*$/, 'maxRecipients', ['max']],
  [/^Attachment has no file data\.$/, 'attachmentEmpty'],
  [/^(No file provided|No file uploaded)$/, 'noFile'],
  [/^This file is larger than (\d+) MB.*$/, 'fileTooBig', ['size']],
  [/^This \w+ is ([\d.]+) MB\. WhatsApp allows up to ([\d.]+) MB\.$/, 'mediaTooBig', ['size', 'limit']],
  [/^The microphone picked up no sound\..*$/, 'micSilent'],
  [/^The recording was empty\..*$/, 'recordingEmpty'],
  [/^This voice note could not be prepared for WhatsApp\..*$/, 'voicePrepFailed'],
  [/^WhatsApp accepted the message but returned no ID\.$/, 'noMessageId'],
  [/^Invalid snoozedUntil date$/, 'invalidSnooze'],
  [/^Could not analyze:.*$/, 'cannotAnalyze'],
  [/^Invalid push subscription$/, 'invalidPush'],

  // WhatsApp connection
  [/^(WhatsApp is not connected yet\.|Connect a number first\.|Connect the WhatsApp Business API first\.)$/, 'waNotConnected'],
  [/^This account is not connected to the WhatsApp Business API yet\..*$/, 'notConnectedApi'],
  [/^Only a manager can change the WhatsApp connection\.$/, 'managerOnlyWa'],
  [/^WhatsApp is (configured|managed) per client\..*$/, 'perClient'],
  [/^Meta says this token is not valid\.$/, 'metaTokenInvalid'],
  [/^Paste your access token to continue\.$/, 'pasteToken'],
  [/^Paste your App Secret to continue\.$/, 'pasteSecret'],
  [/^Reconnect with your App Secret first\.$/, 'reconnectSecret'],
  [/^That App Secret does not belong to the app this token was made for\.$/, 'appSecretMismatch'],
  [/^Phone Number ID is required$/, 'phoneIdRequired'],
  [/^That Phone Number ID is already connected to another account.*$/, 'phoneIdTaken'],
  [/^Meta has temporarily restricted this WhatsApp number\..*$/, 'metaRestricted'],
  [/^Meta reported: (.+)$/, 'metaReported', ['reason']],
  [/^This server cannot store (WhatsApp )?credentials securely yet.*$/, 'serverNotReady'],

  // Templates
  [/^A template needs body text before it can be submitted to WhatsApp\.$/, 'templateNeedsBody'],
  [/^Add your WhatsApp Business Account ID \(WABA ID\) in Settings before submitting templates\.$/, 'wabaRequired'],
  [/^Connect the WhatsApp Business API in Settings before submitting templates\.$/, 'connectApiFirstTemplates'],
  [/^Templates with an image, video or document header need your Meta App ID\..*$/, 'templateNeedsAppId'],
  [/^The template (header )?attachment could not be read\..*$/, 'templateAttachmentUnreadable'],

  // Broadcasts and interactive messages
  [/^A broadcast cannot be scheduled more than a year ahead\.$/, 'scheduleTooFar'],
  [/^A broadcast that is \w+ can no longer be edited\..*$/, 'broadcastLocked'],
  [/^Broadcast is (no longer paused\.|not paused)$/, 'broadcastNotPaused'],
  [/^Broadcast is not currently sending$/, 'broadcastNotSending'],
  [/^Only a scheduled broadcast can be unscheduled\.$/, 'onlyScheduledUnschedule'],
  [/^Only a sending or paused broadcast can be cancelled\.$/, 'onlyCancelSending'],
  [/^This broadcast has already been sent\.$/, 'alreadySent'],
  [/^This broadcast is already sending\.$/, 'alreadySending'],
  [/^This broadcast was just started by someone else\.$/, 'startedByOther'],
  [/^This campaign was rated CRITICAL risk\..*$/, 'criticalRisk'],
  [/^That time has already passed.*$/, 'timePassed'],
  [/^Failed to load targeting options$/, 'targetingFailed'],
  [/^A call-to-action message needs a URL\.$/, 'ctaNeedsUrl'],
  [/^A list message needs at least one section\.$/, 'listNeedsSection'],
  [/^An interactive message needs at least one button\.$/, 'interactiveNeedsButton'],
  [/^(.+)\. Edit the campaign to fix it, then resume\.$/, 'fixCampaign', ['reason']],

  // AI
  [/^Empty response from AI provider$/, 'aiEmpty'],
  [/^Failed to generate reply\..*$/, 'aiFailed'],
  [/^No API key configured\..*$/, 'noAiKey'],
  [/^No AI provider registered$/, 'noAiProvider'],
  [/^CRM Assistant is disabled$/, 'assistantDisabled'],

  [/^Something went wrong$/, 'generic'],
];

function statusKey(status?: number): string {
  if (status === undefined) return 'default';
  if ([400, 401, 403, 404, 409, 413, 422, 429].includes(status)) return String(status);
  if (status >= 500) return '500';
  return 'default';
}

/** The server's message in the reader's language. */
export function localizeServerMessage(message: string, status?: number): string {
  const text = (message || '').trim();
  for (const [re, key, names] of RULES) {
    const m = text.match(re);
    if (!m) continue;
    const params: Record<string, string> = {};
    names?.forEach((n, i) => { params[n] = m[i + 1]; });
    return i18n.t(`errors:server.${key}`, params);
  }
  const english = (i18n.language || 'en').startsWith('en');
  // English readers keep the server's own sentence when it is one; the
  // client's generic fallbacks ("API request failed: …") never are.
  if (english && text && !/^API request failed/.test(text)) return text;
  // Already in Arabic (e.g. an AI reply) — keep it.
  if (/[؀-ۿ]/.test(text)) return text;
  return i18n.t(`errors:status.${statusKey(status)}`);
}
