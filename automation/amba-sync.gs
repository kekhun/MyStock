// Bind to a dedicated private spreadsheet. Install a time-driven trigger
// for runMyStockAmbaSync, not onEdit (API edits do not fire onEdit).
function runMyStockAmbaSync() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const props = PropertiesService.getScriptProperties();
    const url = props.getProperty('MYSTOCK_PROJECT_URL');
    const key = props.getProperty('MYSTOCK_PUBLIC_KEY');
    const token = props.getProperty('MYSTOCK_AMBA_TOKEN');
    const sheetId = props.getProperty('MYSTOCK_QUEUE_SHEET_ID');
    if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url || '') ||
        !key || !/^[0-9a-f]{64}$/.test(token || '') || !sheetId) {
      throw new Error('MyStock sync configuration is incomplete');
    }
    const sheet = SpreadsheetApp.openById(sheetId).getSheetByName('AMBA Queue');
    if (!sheet) throw new Error('MyStock queue tab is missing');
    const rows = sheet.getDataRange().getValues();
    if (rows[0].slice(0, 4).join('|') !== 'Revision|State|Changes JSON|Last result') {
      throw new Error('Unexpected MyStock queue headers');
    }
    for (let index = 1; index < rows.length; index++) {
      const [revision, state, body] = rows[index];
      if (state === 'applied' || state === '') continue;
      if (state !== 'ready' || !Number.isSafeInteger(revision) || revision < 1 || typeof body !== 'string') return;
      const changes = JSON.parse(body);
      const response = UrlFetchApp.fetch(url + '/rest/v1/rpc/mystock_apply_amba', {
        method: 'post',
        contentType: 'application/json',
        headers: { apikey: key },
        payload: JSON.stringify({p_token: token, p_revision: revision, p_changes: changes}),
        followRedirects: false,
        muteHttpExceptions: true
      });
      if (response.getResponseCode() === 200) {
        const result = JSON.parse(response.getContentText());
        if (result.revision !== revision || !['applied', 'already_applied'].includes(result.status)) {
          throw new Error('MyStock sync acknowledgement was not verified');
        }
        const check = sheet.getRange(index + 1, 1, 1, 3).getValues()[0];
        if (check[0] !== revision || check[1] !== 'ready' || check[2] !== body) {
          throw new Error('MyStock queue changed during sync');
        }
        sheet.getRange(index + 1, 2, 1, 3).setValues([['applied', body, result.status]]);
        continue;
      }
      const status = response.getResponseCode();
      if (status === 429 || status >= 500) return; // retry the same revision on next scheduled run
      sheet.getRange(index + 1, 2, 1, 3).setValues([['blocked', body, 'HTTP ' + status]]);
      return; // never skip a blocked revision
    }
  } finally { lock.releaseLock(); }
}
