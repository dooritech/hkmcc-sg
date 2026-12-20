(function (global) {
  'use strict';

  // 실제 배포된 Google Apps Script 웹 앱(/exec) URL로 교체하세요.
  const API_BASE_URL = 'https://script.google.com/macros/s/AKfycbyFy7PWYujNyH5sS1TpjxyRH9x7jIiFbrnKMJ5-MXZQwt2bSrRFvDN0SgYmf4eBNBvp/exec';
  const JSONP_TIMEOUT_MS = 15000;

  function ensureConfigured() {
    if (!API_BASE_URL || API_BASE_URL.includes('YOUR_DEPLOYMENT_ID')) {
      throw new Error('api.js의 API_BASE_URL을 실제 Apps Script 웹 앱(/exec) 주소로 설정해 주세요.');
    }
  }

  function buildUrl(params) {
    ensureConfigured();
    const url = new URL(API_BASE_URL);
    Object.keys(params || {}).forEach((key) => {
      const val = params[key];
      if (val !== undefined && val !== null && String(val) !== '') {
        url.searchParams.set(key, String(val));
      }
    });
    return url.toString();
  }

  function jsonpRequest(params) {
    return new Promise((resolve, reject) => {
      let script = null;
      let timer = null;
      let settled = false;

      const callbackName = '__parishJsonp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);

      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        try {
          delete global[callbackName];
        } catch (_) {
          global[callbackName] = undefined;
        }
        if (script && script.parentNode) {
          script.parentNode.removeChild(script);
        }
      };

      global[callbackName] = (data) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(data);
      };

      try {
        script = document.createElement('script');
        script.async = true;
        script.src = buildUrl(Object.assign({}, params, { callback: callbackName, _ts: Date.now() }));

        script.onerror = () => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error('Apps Script JSONP 호출에 실패했습니다.'));
        };

        timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error('Apps Script JSONP 응답 시간이 초과되었습니다.'));
        }, JSONP_TIMEOUT_MS);

        (document.head || document.body || document.documentElement).appendChild(script);
      } catch (err) {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      }
    });
  }

  async function postApi(action, payload) {
    ensureConfigured();

    const response = await fetch(API_BASE_URL, {
      method: 'POST',
      // Apps Script 웹 앱 CORS/프리플라이트 회피를 위해 text/plain 사용
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: action,
        payload: payload || {}
      })
    });

    const rawText = await response.text();
    let parsed = null;
    try {
      parsed = JSON.parse(rawText);
    } catch (_) {
      throw new Error('서버 응답을 JSON으로 파싱할 수 없습니다: ' + rawText.slice(0, 200));
    }

    if (!response.ok) {
      throw new Error((parsed && parsed.message) || ('HTTP ' + response.status + ' 오류'));
    }

    return parsed;
  }

  const ParishApi = {
    // 신자 목록 조회 (JSONP -> 배열 반환)
    getMembers: async () => {
      const res = await jsonpRequest({ action: 'list' });
      if (Array.isArray(res)) return res;
      if (res && res.success === false) {
        throw new Error(res.message || '신자 목록 조회에 실패했습니다.');
      }
      return Array.isArray(res && res.data) ? res.data : [];
    },

    // 선물 프로젝트 및 수령기록 조회
    getGiftProjectData: () => jsonpRequest({ action: 'projects' }),

    // 구역장·반장 스코프 명단 조회
    getScopedRosterForLeader: (payload) =>
      jsonpRequest({
        action: 'leaderRoster',
        phone: payload && payload.phone ? String(payload.phone).trim() : ''
      }),

    // 관리자 포털: 구역장·반장 직분 리스트 조회
    getLeaderAssignments: () => jsonpRequest({ action: 'leaderAssignments' }),

    // 관리자 포털: 구역장·반장 임명/수정/해제 저장
    saveLeaderAssignments: (payload) => postApi('saveLeaderAssignments', payload),

    // 신자 CRUD 및 세대(FID) 일괄 등록
    addMember: (payload) => postApi('addMember', payload),
    addHouseholdMembers: (payload) => postApi('addHouseholdMembers', payload),
    updateMember: (payload) => postApi('updateMember', payload),
    deleteMember: (payload) => postApi('deleteMember', payload),
    hardDeleteMember: (payload) => postApi('hardDeleteMember', payload),

    // 선물 프로젝트 및 수령기록 쓰기
    saveGiftProject: (payload) => postApi('saveGiftProject', payload),
    initProjectMembers: (projectId) => postApi('initProjectMembers', { projectId: projectId }),
    saveGiftRecord: (payload) => postApi('saveGiftRecord', payload),
    toggleHouseholdGiftForLeader: (payload) => postApi('toggleHouseholdGiftForLeader', payload)
  };

  global.ParishApi = ParishApi;
})(window);
