'use client';

import { useTranslation } from 'react-i18next';
import { Camera, FileText, StickyNote, Video } from 'lucide-react';
import { useVoiceWave } from '@/lib/voice-wave';
import { MicGlyph, formatClock } from './VoiceNotePlayer';

/** Everything needed to draw "this replies to that". */
export interface QuotedInfo {
  /** null when the original is not in the CRM. */
  id: string | null;
  /** null when we can't tell who wrote it. */
  fromMe: boolean | null;
  kind: 'text' | 'image' | 'video' | 'voice' | 'document' | 'sticker';
  text: string;
  url?: string | null;
  duration?: number | null;
}

const LABEL = {
  image: 'message.imageMessage',
  video: 'message.videoMessage',
  voice: 'message.voiceNote',
  document: 'message.documentFile',
  sticker: 'message.stickerMessage',
} as const;

export default function QuoteCard({ quoted, name, className = '', onClick }: {
  quoted: QuotedInfo;
  /** The contact's name, for messages they wrote. */
  name?: string | null;
  className?: string;
  onClick?: () => void;
}) {
  const { t, i18n } = useTranslation('chat');
  const { kind, fromMe, url } = quoted;
  const wave = useVoiceWave(kind === 'voice' ? url : null, kind === 'voice');
  const length = wave?.duration || quoted.duration;

  const author = fromMe === null ? null : fromMe ? t('message.you') : name || null;
  const tone = fromMe === false ? 'text-[#7F66FF] dark:text-[#A791FF]' : 'text-[#06A77D] dark:text-[#06CF9C]';
  const text = quoted.text || (kind === 'text' ? t('message.originalMessage') : t(LABEL[kind]));
  const icon = 'me-1 inline-block h-[15px] w-[15px] shrink-0 align-[-2.5px]';
  const thumb = url && (kind === 'image' || kind === 'sticker' || kind === 'video');

  const body = (
    <>
      <span className={`absolute inset-y-0 start-0 w-1 bg-current ${tone}`} aria-hidden="true" />
      <span className="min-w-0 flex-1 py-[6px] pe-2.5 ps-3">
        {author && <span className={`block truncate text-[13px] font-semibold leading-[18px] ${tone}`}><bdi>{author}</bdi></span>}
        <span className="line-clamp-3 break-words text-[13.5px] leading-[18px] text-ink-3 [overflow-wrap:anywhere]">
          {kind === 'voice' && <MicGlyph className="me-1 inline-block h-[15px] w-[12px] align-[-2.5px]" />}
          {kind === 'image' && <Camera className={icon} aria-hidden="true" />}
          {kind === 'video' && <Video className={icon} aria-hidden="true" />}
          {kind === 'document' && <FileText className={icon} aria-hidden="true" />}
          {kind === 'sticker' && <StickyNote className={icon} aria-hidden="true" />}
          <bdi>{text}</bdi>
          {kind === 'voice' && !!length && <span className="tabular-nums"> ({formatClock(length)})</span>}
        </span>
      </span>
      {thumb && (
        <span className="relative w-[54px] shrink-0 self-stretch overflow-hidden" aria-hidden="true">
          {kind === 'video'
            ? <video src={`${url}#t=0.1`} muted playsInline preload="metadata" className="absolute inset-0 h-full w-full object-cover" />
            : <img src={url} alt="" loading="lazy" onError={(e) => { e.currentTarget.parentElement!.style.display = 'none'; }} className="absolute inset-0 h-full w-full object-cover" />}
        </span>
      )}
    </>
  );
  // The bar stays on the page's own side, whatever language the bubble is in.
  const dir = i18n.dir();
  const cls = `relative flex min-h-[46px] items-stretch overflow-hidden rounded-[7px] text-start ${className}`;

  return onClick
    ? <button type="button" dir={dir} onClick={onClick} aria-label={`${t('message.goToQuoted')}: ${author ? `${author}, ` : ''}${text}`} className={`${cls} transition-[filter] duration-150 hover:brightness-95 dark:hover:brightness-110`}>{body}</button>
    : <div dir={dir} className={cls}>{body}</div>;
}
