const EXPECTED_ORIGIN = 'https://marcusdhaynes.github.io';
const CLIENT_ID = '31217688498-desd199oltta2mm5irfs45k70i7937jn.apps.googleusercontent.com';
const PROJECT_NUMBER = '31217688498';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const EXPECTED_NAME = 'Mnemosyne - Private Storage';
const button = document.querySelector('#selectFolder');
const status = document.querySelector('#folderStatus');
const operatorKey = document.querySelector('#operatorKey');
const pickerKey = document.querySelector('#pickerKey');
const validKey = key => /^AIza[A-Za-z0-9_-]{35,42}$/.test(key);
const say = message => { status.textContent = message; };
const reset = message => { button.disabled = false; say(message); };

async function initialize() {
  if (location.origin !== EXPECTED_ORIGIN) {
    say('Open this setup page on Mnemosyne’s official website.');
    return;
  }
  const cfg = await fetch('./owner-drive-picker-config.json', { cache: 'no-store', redirect: 'error' }).then(r => {
    if (!r.ok) throw new Error();
    return r.json();
  });
  const key = typeof cfg?.pickerBrowserKey === 'string' ? cfg.pickerBrowserKey : '';
  if (validKey(key)) {
    operatorKey.hidden = true;
    await prepare(key);
    return;
  }
  operatorKey.hidden = false;
  say('Waiting for the administrator’s restricted Picker key.');
  const acceptKey = () => {
    const input = pickerKey.value.trim();
    if (!validKey(input)) return;
    pickerKey.removeEventListener('input', acceptKey);
    pickerKey.value = '';
    operatorKey.hidden = true;
    say('Loading Google’s folder picker…');
    prepare(input).catch(() => say('Google’s folder picker is currently unavailable.'));
  };
  pickerKey.addEventListener('input', acceptKey);
}

async function prepare(key) {
  if (typeof window.gapi?.load !== 'function' || typeof window.google?.accounts?.oauth2?.initTokenClient !== 'function') throw new Error();
  await new Promise((resolve, reject) => window.gapi.load('picker', { callback: resolve, onerror: reject, timeout: 12000, ontimeout: reject }));
  const picker = window.google.picker;
  if (!picker?.PickerBuilder || !picker?.DocsView) throw new Error();
  const tokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID,
    scope: SCOPE,
    include_granted_scopes: false,
    error_callback: () => reset('Google sign-in did not open or was closed. Try again if you’re ready.'),
    callback: result => {
      if (result?.error || typeof result?.access_token !== 'string' ||
          !window.google.accounts.oauth2.hasGrantedAllScopes(result, SCOPE)) {
        reset('Google did not grant the folder permission. No files were uploaded.');
        return;
      }
      try {
        const view = new picker.DocsView(picker.ViewId.FOLDERS)
          .setIncludeFolders(true).setSelectFolderEnabled(true).setMode(picker.DocsViewMode.LIST);
        const dialog = new picker.PickerBuilder()
          .setAppId(PROJECT_NUMBER)
          .setDeveloperKey(key)
          .setOAuthToken(result.access_token)
          .setOrigin(EXPECTED_ORIGIN)
          .addView(view)
          .setCallback(data => {
            const action = data?.[picker.Response.ACTION];
            if (action === picker.Action.CANCEL) reset('Folder selection was canceled. No files were uploaded.');
            if (action === picker.Action.PICKED) {
              const docs = data?.[picker.Response.DOCUMENTS];
              const name = docs?.[0]?.[picker.Document.NAME];
              if (docs?.length !== 1 || name !== EXPECTED_NAME) {
                reset('That is not the named backup folder. The storage destination was not changed.');
                return;
              }
              reset('Folder selected. Mnemosyne still needs to verify access before backups can start.');
            }
          }).build();
        dialog.setVisible(true);
      } catch {
        reset('Google’s folder picker could not open. No files were uploaded.');
      }
    }
  });
  button.addEventListener('click', () => {
    button.disabled = true;
    say('Waiting for Google account and folder selection…');
    try { tokenClient.requestAccessToken({ prompt: 'select_account' }); }
    catch { reset('Google sign-in could not open. Try again if you’re ready.'); }
  });
  reset('Ready. Choose the existing folder in the designated owner’s Google account.');
}
initialize().catch(() => say('Google’s folder picker is currently unavailable.'));
