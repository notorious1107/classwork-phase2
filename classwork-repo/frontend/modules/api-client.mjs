export function createApiClient(win, getSession, onUnauthorized) {
  async function apiResponse(path, method = 'GET', data) {
    const user = getSession();
    const headers = data === undefined ? {} : { 'Content-Type': 'application/json' };
    if (user) headers['X-Classwork-User'] = String(user.id);
    let response;
    try {
      response = await win.fetch(`/api${path}`, { method, credentials: 'same-origin', headers,
        body: data === undefined ? undefined : JSON.stringify(data) });
    } catch { throw new Error('连接失败，请检查网络后重试。未保存的答案仍保留在本页。'); }
    if (!response.ok) {
      const result = await response.json();
      if (response.status === 401 && user && getSession() === user) onUnauthorized();
      throw Object.assign(new Error(result.error || '操作失败，请重试'), { status: response.status, code: result.code, draftRevision: result.draftRevision, answers: result.answers });
    }
    return response;
  }
  async function api(path, method, data) {
    const response = await apiResponse(path, method, data);
    const result = await response.json();
    for (const a of Array.isArray(result) ? result : [result]) if (a.serverNow) a.receivedAt = win.performance.now();
    return result;
  }
  return {raw:apiResponse,json:api};
}
