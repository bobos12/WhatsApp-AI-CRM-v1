import type { Metadata } from 'next';
import { CONTACT_EMAIL, LegalPage, h2 } from '../legal';

export const metadata: Metadata = { title: 'Privacy Policy — Neon CRM' };

export default function PrivacyPage() {
  const mail = <a href={`mailto:${CONTACT_EMAIL}`} style={{ color: '#3DF5A6' }}>{CONTACT_EMAIL}</a>;
  return (
    <LegalPage
      title="Privacy Policy"
      titleAr="سياسة الخصوصية"
      childrenAr={
        <>
          <p>Neon CRM نظام لإدارة العملاء ومحادثات واتساب للأعمال. توضح هذه السياسة البيانات التي نجمعها وكيف نستخدمها.</p>
          <h2 style={h2}>البيانات التي نجمعها</h2>
          <ul>
            <li>بيانات حساب المستخدم: الاسم والبريد الإلكتروني والدور.</li>
            <li>بيانات العملاء التي تضيفها أو تصل من مصادرك: الاسم ورقم الجوال والبريد والوسوم والملاحظات.</li>
            <li>رسائل واتساب المرسلة والمستلمة عبر رقم نشاطك التجاري.</li>
            <li>عند ربط Google: عنوان بريد حساب Google، ومحتوى جداول Google Sheets التي تختارها أنت فقط (صلاحية drive.file). لا نصل إلى أي ملف آخر في Google Drive.</li>
          </ul>
          <h2 style={h2}>كيف نستخدم البيانات</h2>
          <p>نستخدم البيانات فقط لتشغيل الخدمة: استيراد العملاء، وإرسال الرسائل، وتشغيل الأتمتة، وكتابة حالة العميل في الورقة إذا فعّلت ذلك. لا نبيع البيانات ولا نستخدمها للإعلانات.</p>
          <h2 style={h2}>بيانات Google</h2>
          <p>استخدام Neon CRM للمعلومات المستلمة من واجهات Google ونقلها إلى أي تطبيق آخر يلتزم بـ <a href="https://developers.google.com/terms/api-services-user-data-policy" style={{ color: '#3DF5A6' }}>سياسة بيانات مستخدمي خدمات Google API</a>، بما في ذلك متطلبات الاستخدام المحدود (Limited Use). لا تُستخدم بيانات Google لتدريب نماذج ذكاء اصطناعي عامة.</p>
          <h2 style={h2}>المشاركة والتخزين</h2>
          <p>نشارك البيانات فقط مع مزودي الخدمة اللازمين لتشغيلها (Meta لواتساب، ومزودي الاستضافة وقواعد البيانات، ومزود الذكاء الاصطناعي لصياغة ردود الوكيل). تُخزَّن رموز الوصول مشفّرة.</p>
          <h2 style={h2}>الحذف وإلغاء الوصول</h2>
          <p>يمكنك فصل Google من صفحة التكاملات في أي وقت، أو إلغاء الوصول من <a href="https://myaccount.google.com/permissions" style={{ color: '#3DF5A6' }}>إعدادات حساب Google</a>. لطلب حذف بياناتك راسلنا على {mail}.</p>
        </>
      }
    >
      <p>Neon CRM is a customer-management and WhatsApp Business messaging system. This policy explains what data we collect and how we use it.</p>
      <h2 style={h2}>Data we collect</h2>
      <ul>
        <li>User account data: name, email address and role.</li>
        <li>Customer data you add or that arrives from your connected sources: name, phone number, email, tags and notes.</li>
        <li>WhatsApp messages sent and received through your business number.</li>
        <li>When you connect Google: your Google account email address, and the contents of only the Google Sheets files you pick (drive.file scope). We cannot access any other file in your Google Drive.</li>
      </ul>
      <h2 style={h2}>How we use data</h2>
      <p>We use data only to provide the service: importing leads, sending messages, running automations, and writing a lead&apos;s status back to your sheet when you enable it. We do not sell data or use it for advertising.</p>
      <h2 style={h2}>Google user data</h2>
      <p>
        Neon CRM&apos;s use and transfer to any other app of information received from Google APIs will adhere to the{' '}
        <a href="https://developers.google.com/terms/api-services-user-data-policy" style={{ color: '#3DF5A6' }}>Google API Services User Data Policy</a>, including the Limited Use requirements. Google user data is not used to train generalized AI models.
      </p>
      <h2 style={h2}>Sharing and storage</h2>
      <p>We share data only with the service providers needed to run the service (Meta for WhatsApp, hosting and database providers, and the AI provider that drafts the agent&apos;s replies). Access tokens are stored encrypted.</p>
      <h2 style={h2}>Deletion and revoking access</h2>
      <p>
        You can disconnect Google from the Integrations page at any time, or revoke access in your{' '}
        <a href="https://myaccount.google.com/permissions" style={{ color: '#3DF5A6' }}>Google account settings</a>. To request deletion of your data, email {mail}.
      </p>
    </LegalPage>
  );
}
