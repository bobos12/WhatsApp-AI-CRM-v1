import type { Metadata } from 'next';
import { CONTACT_EMAIL, LegalPage, h2 } from '../legal';

export const metadata: Metadata = { title: 'Terms of Service — Neon CRM' };

export default function TermsPage() {
  const mail = <a href={`mailto:${CONTACT_EMAIL}`} style={{ color: '#3DF5A6' }}>{CONTACT_EMAIL}</a>;
  return (
    <LegalPage
      title="Terms of Service"
      titleAr="شروط الخدمة"
      childrenAr={
        <>
          <p>باستخدامك Neon CRM فإنك توافق على هذه الشروط.</p>
          <h2 style={h2}>الاستخدام</h2>
          <p>تُستخدم الخدمة لإدارة عملاء نشاطك التجاري والتواصل معهم. أنت مسؤول عن صحة البيانات التي تضيفها، وعن الحصول على موافقة عملائك قبل مراسلتهم، وعن الالتزام بسياسات واتساب للأعمال وMeta.</p>
          <h2 style={h2}>الحسابات</h2>
          <p>أنت مسؤول عن الحفاظ على سرية بيانات الدخول لحسابك ولحسابات فريقك.</p>
          <h2 style={h2}>الخدمات الخارجية</h2>
          <p>تعتمد بعض المزايا على خدمات خارجية مثل واتساب وGoogle، وتخضع لشروط تلك الخدمات.</p>
          <h2 style={h2}>إخلاء المسؤولية</h2>
          <p>تُقدَّم الخدمة «كما هي» دون ضمانات. لا نتحمل مسؤولية الأضرار غير المباشرة الناتجة عن استخدامها.</p>
          <h2 style={h2}>التواصل</h2>
          <p>لأي استفسار راسلنا على {mail}.</p>
        </>
      }
    >
      <p>By using Neon CRM you agree to these terms.</p>
      <h2 style={h2}>Use of the service</h2>
      <p>The service is for managing and communicating with your business&apos;s customers. You are responsible for the data you add, for obtaining your customers&apos; consent before messaging them, and for following WhatsApp Business and Meta policies.</p>
      <h2 style={h2}>Accounts</h2>
      <p>You are responsible for keeping your and your team&apos;s login details secure.</p>
      <h2 style={h2}>Third-party services</h2>
      <p>Some features rely on third-party services such as WhatsApp and Google, which are subject to their own terms.</p>
      <h2 style={h2}>Disclaimer</h2>
      <p>The service is provided &quot;as is&quot; without warranties. We are not liable for indirect damages arising from its use.</p>
      <h2 style={h2}>Contact</h2>
      <p>For any questions, email {mail}.</p>
    </LegalPage>
  );
}
