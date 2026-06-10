// #region debug-point product-save-server-runtime
export const reportProductSaveServerDebug = async (hypothesisId, msg, data = {}) => {
  try {
    await fetch('http://127.0.0.1:7777/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'product-save-slow',
        runId: 'pre-fix-backend',
        hypothesisId,
        location: 'server.js',
        msg: `[DEBUG] ${msg}`,
        data,
        ts: Date.now(),
      }),
    });
  } catch {}
};
// #endregion

// #region debug-point cashier-refresh-slow
export const reportCashierPerfDebug = async (hypothesisId, msg, data = {}) => {
  if (process.env.CASHIER_REFRESH_DEBUG !== '1') return;
  try {
    await fetch('http://127.0.0.1:7777/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'cashier-refresh-slow',
        runId: 'pre-fix-backend',
        hypothesisId,
        location: 'server.js',
        msg: `[DEBUG] ${msg}`,
        data,
        ts: Date.now(),
      }),
    });
  } catch {}
};
// #endregion
