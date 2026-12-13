'use client';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Zap } from 'lucide-react';
import { Modal, ModalHeader, ModalBody, ModalFooter } from '../ui/modal';

interface AutomationRule {
  id: string;
  name: string;
  trigger: string;
  keyword: string | null;
  response: string;
  isActive: boolean;
  createdAt: string;
}

interface RuleFormProps {
  rule: AutomationRule | null;
  onSave: (rule: Partial<AutomationRule>) => void;
  onCancel: () => void;
}

export default function RuleForm({ rule, onSave, onCancel }: RuleFormProps) {
  const { t } = useTranslation('automations');
  const [formData, setFormData] = useState({
    name: rule?.name || '',
    trigger: rule?.trigger || 'KEYWORD',
    keyword: rule?.keyword || '',
    response: rule?.response || '',
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(formData);
  };

  return (
    <Modal open onClose={onCancel} size="md">
      <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
        <ModalHeader title={rule ? t('form.editTitle') : t('form.createTitle')} icon={Zap} tone="brand" />
        <ModalBody className="space-y-4">
          <div>
            <label className="label">{t('form.name')}</label>
            <input
              type="text"
              required
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              className="field"
            />
          </div>

          <div>
            <label className="label">{t('form.trigger')}</label>
            <select
              value={formData.trigger}
              onChange={(e) => setFormData({ ...formData, trigger: e.target.value })}
              className="field"
            >
              <option value="KEYWORD">{t('triggers.KEYWORD')}</option>
              <option value="FIRST_MESSAGE">{t('triggers.FIRST_MESSAGE')}</option>
              <option value="ANY_MESSAGE">{t('triggers.ANY_MESSAGE')}</option>
              <option value="OUTSIDE_HOURS">{t('triggers.OUTSIDE_HOURS')}</option>
            </select>
          </div>

          {formData.trigger === 'KEYWORD' && (
            <div>
              <label className="label">{t('form.keyword')}</label>
              <input
                type="text"
                required
                value={formData.keyword}
                onChange={(e) => setFormData({ ...formData, keyword: e.target.value })}
                className="field"
              />
            </div>
          )}

          <div>
            <label className="label">{t('form.response')}</label>
            <textarea
              required
              rows={4}
              value={formData.response}
              onChange={(e) => setFormData({ ...formData, response: e.target.value })}
              className="field"
            />
          </div>
        </ModalBody>
        <ModalFooter>
          <button type="button" onClick={onCancel} className="btn btn-secondary">
            {t('form.cancel')}
          </button>
          <button type="submit" className="btn btn-primary">
            {t('form.save')}
          </button>
        </ModalFooter>
      </form>
    </Modal>
  );
}
