import { EventEmitter } from 'node:events';
import type { LeadSourceType } from '@prisma/client';

/**
 * In-process signal that a lead finished ingesting. The automations engine
 * (step 3) subscribes; ingestion does not know or care who listens. Listeners
 * run inside the emitting tenant's scope (AsyncLocalStorage flows through).
 */
export interface LeadIngestedEvent {
  tenantId: string;
  eventId: string;
  sourceId: string;
  sourceType: LeadSourceType;
  sourceName: string;
  contactId: string;
  isNewContact: boolean;
  /** A row that was already in the source when it was connected. */
  isBackfill: boolean;
  /** Mapped values (name, email, city, campaign…) for template variables. */
  fields: Record<string, string>;
}

class IntegrationEvents extends EventEmitter {
  emitLeadIngested(event: LeadIngestedEvent) {
    this.emit('lead.ingested', event);
  }
  onLeadIngested(listener: (event: LeadIngestedEvent) => void | Promise<void>) {
    this.on('lead.ingested', listener);
  }
}

export const integrationEvents = new IntegrationEvents();
