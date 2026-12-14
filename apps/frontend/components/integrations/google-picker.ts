'use client';

/**
 * Google Picker, loaded on demand. With the `drive.file` scope, picking a file
 * here is what grants Neon access to it: nothing else in the person's Drive is
 * visible to us. The Picker needs the project number as appId for that grant.
 */

declare global {
  interface Window {
    gapi?: any;
    google?: any;
  }
}

let loading: Promise<void> | null = null;

function loadPicker(): Promise<void> {
  if (window.google?.picker) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.onload = () => window.gapi.load('picker', { callback: () => resolve(), onerror: () => reject(new Error('picker')) });
    script.onerror = () => {
      loading = null;
      reject(new Error('picker'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export interface PickedFile {
  id: string;
  name: string;
  lastEditedUtc?: number;
}

export async function pickSpreadsheet(opts: { accessToken: string; apiKey: string; appId: string; locale: string; title: string }): Promise<PickedFile | null> {
  await loadPicker();
  const { picker } = window.google;
  return new Promise((resolve) => {
    const view = new picker.DocsView(picker.ViewId.SPREADSHEETS).setMode(picker.DocsViewMode.LIST).setOwnedByMe(false);
    const p = new picker.PickerBuilder()
      .addView(view)
      .addView(new picker.DocsView(picker.ViewId.SPREADSHEETS).setOwnedByMe(true))
      .setOAuthToken(opts.accessToken)
      .setDeveloperKey(opts.apiKey)
      .setAppId(opts.appId)
      .setLocale(opts.locale)
      .setTitle(opts.title)
      .enableFeature(picker.Feature.SUPPORT_DRIVES)
      .setCallback((data: any) => {
        const action = data[picker.Response.ACTION];
        if (action === picker.Action.PICKED) {
          const doc = data[picker.Response.DOCUMENTS][0];
          resolve({ id: doc[picker.Document.ID], name: doc[picker.Document.NAME], lastEditedUtc: doc[picker.Document.LAST_EDITED_UTC] });
        } else if (action === picker.Action.CANCEL) {
          resolve(null);
        }
      })
      .build();
    p.setVisible(true);
  });
}
