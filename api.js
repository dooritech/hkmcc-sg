// 배포한 Google Apps Script 웹 앱 URL(/exec)로 교체하세요.
const API_BASE_URL = 'https://script.google.com/macros/s/AKfycbxIzQ7jnnuTlVEstMoJfAjz9CUhV-WF1QB37RlxFvCGLusuqvRf75tgnSm0c-3Ez-Md/exec';

function jsonpRequest(params) {
  return new Promise((resolve, reject) => {
    const cbName = '__gas_cb_' + Date.now() + '_' + Math.floor(Math.random() * 1e6);
    const url = new URL(API_BASE_URL);
    Object.entries(params || {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    });
    url.searchParams.set('callback', cbName);

    const script = document.createElement('script');
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('API 응답 시간이 초과되었습니다.'));
    }, 20000);

    function cleanup() {
      clearTimeout(timer);
      delete window[cbName];
      if (script.parentNode) script.parentNode.removeChild(script);
    }

    window[cbName] = (data) => {
      cleanup();
      resolve(data);
    };

    script.onerror = () => {
      cleanup();
      reject(new Error('Apps Script JSONP 호출에 실패했습니다.'));
    };

    script.src = url.toString();
    document.body.appendChild(script);
  });
}

async function postApi(action, payload) {
  const res = await fetch(API_BASE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, payload: payload || {} })
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch (_) {
    throw new Error('서버 응답을 JSON으로 파싱할 수 없습니다.');
  }
}

window.ParishApi = {
  getMembers: async () => {
    const data = await jsonpRequest({ action: 'list' });
    if (!data || data.success === false) throw new Error((data && data.message) || '명단 조회 실패');
    return Array.isArray(data.data) ? data.data : [];
  },
  getLeaderAssignments: () => jsonpRequest({ action: 'leaderAssignments' }),
  saveLeaderAssignments: (payload) => postApi('saveLeaderAssignments', payload),
  getGiftProjectData: () => jsonpRequest({ action: 'projects' }),
  getScopedRosterForLeader: (authPayload) =>
    jsonpRequest({ action: 'leaderRoster', phone: (authPayload && authPayload.phone) || '' }),
  addMember: (payload) => postApi('addMember', payload),
  updateMember: (payload) => postApi('updateMember', payload),
  deleteMember: (payload) => postApi('deleteMember', payload),
  saveGiftProject: (payload) => postApi('saveGiftProject', payload),
  initProjectMembers: (projectId) => postApi('initProjectMembers', { projectId }),
  saveGiftRecord: (payload) => postApi('saveGiftRecord', payload),
  toggleHouseholdGiftForLeader: (payload) => postApi('toggleHouseholdGiftForLeader', payload)
};
