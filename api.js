(function (global) {
  'use strict';

  // 실제 배포된 Google Apps Script 웹 앱(/exec) URL로 교체하세요.
  const API_BASE_URL = 'https://script.google.com/macros/s/AKfycbxynLAZgIak4ww_Ju1nv56X496nB3PwdyL7ZCDuTogmpIa4-DOPw5tkA340ItoOWD-5/exec';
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

  function normalizeMemberPayload(member) {
    if (!member || typeof member !== 'object') return {};
    const rawPhone = String(
      member.phone || member['전화번호'] || member['연락처'] || member['휴대폰'] || ''
    ).trim();
    return Object.assign({}, member, {
      phone: rawPhone,
      '전화번호': rawPhone
    });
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
          reject(new Error('Apps Script JSONP 호출에 실패했습니다. 배포 권한(모든 사용자)을 확인해 주세요.'));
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
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: action,
        payload: payload || {}
      })
    });

    const rawText = await response.text();
    const trimmed = rawText.trim();

    if (!trimmed) {
      throw new Error(`서버 응답이 비어 있습니다 (HTTP ${response.status}). Apps Script 새 배포 여부를 확인해 주세요.`);
    }

    if (trimmed.startsWith('<!DOCTYPE') || trimmed.startsWith('<html')) {
      throw new Error('Apps Script가 JSON 대신 HTML 페이지를 반환했습니다. 웹 앱 액세스 권한을 "모든 사용자"로 설정했는지 확인해 주세요.');
    }

    let parsed = null;
    try {
      parsed = JSON.parse(trimmed);
    } catch (_) {
      throw new Error('서버 응답을 JSON으로 파싱할 수 없습니다: ' + trimmed.slice(0, 200));
    }

    if (!response.ok) {
      throw new Error((parsed && parsed.message) || ('HTTP ' + response.status + ' 오류'));
    }

    return parsed;
  }

  const ParishApi = {
    getMembers: async () => {
      const res = await jsonpRequest({ action: 'list' });
      if (Array.isArray(res)) return res;
      if (res && res.success === false) {
        throw new Error(res.message || '신자 목록 조회에 실패했습니다.');
      }
      return Array.isArray(res && res.data) ? res.data : [];
    },

    getGiftProjectData: () => jsonpRequest({ action: 'projects' }),

    // 구역장·반장 스코프 명단 조회 (프로젝트 선택 지원)
    getScopedRosterForLeader: (payload) =>
      jsonpRequest({
        action: 'leaderRoster',
        phone: payload && payload.phone ? String(payload.phone).trim() : '',
        projectId: payload && payload.projectId ? String(payload.projectId).trim() : ''
      }),

    getLeaderAssignments: () => jsonpRequest({ action: 'leaderAssignments' }),

    saveLeaderAssignments: (payload) => postApi('saveLeaderAssignments', payload),

    addMember: (payload) => postApi('addMember', normalizeMemberPayload(payload)),

    addHouseholdMembers: (payload) =>
      postApi('addHouseholdMembers', {
        primary: normalizeMemberPayload(payload && payload.primary),
        companions: Array.isArray(payload && payload.companions)
          ? payload.companions.map(normalizeMemberPayload)
          : []
      }),

    updateMember: (payload) => postApi('updateMember', normalizeMemberPayload(payload)),
    deleteMember: (payload) => postApi('deleteMember', payload),
    hardDeleteMember: (payload) => postApi('hardDeleteMember', payload),

    saveGiftProject: (payload) => postApi('saveGiftProject', payload),
    initProjectMembers: (projectId) => postApi('initProjectMembers', { projectId: projectId }),
    saveGiftRecord: (payload) => postApi('saveGiftRecord', payload),
    toggleHouseholdGiftForLeader: (payload) => postApi('toggleHouseholdGiftForLeader', payload)
  };

  global.ParishApi = ParishApi;
})(window);
