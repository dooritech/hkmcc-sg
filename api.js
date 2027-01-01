import { auth, db } from './firebase-config.js';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  writeBatch,
  runTransaction,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const COLLECTIONS = {
  users: 'users',
  households: 'households',
  members: 'members',
  giftProjects: 'gift_projects',
  giftLogs: 'gift_logs',
  meetings: 'meetings',
  attendance: 'meeting_attendance'
};

function normalizeDigits(val) {
  return String(val ?? '').replace(/\D/g, '');
}

function normalizePid(pid) {
  return String(pid ?? '').trim();
}

function getHouseholdKey(memberOrFid, fallbackPid = '') {
  const fid = typeof memberOrFid === 'string'
    ? String(memberOrFid || '').trim()
    : String((memberOrFid && (memberOrFid.fid || memberOrFid.FID)) || '').trim();
  return fid || `__PID_${normalizePid(fallbackPid)}`;
}

function resolveDistributionMode(project) {
  const explicit = String((project && project.distributionMode) || '').trim();
  if (explicit === 'household' || explicit === 'individual') return explicit;
  const perPerson = Number(project && project.perPersonQty) || 0;
  const perHousehold = Number(project && project.perHouseholdQty) || 0;
  return perPerson > 0 && perHousehold === 0 ? 'individual' : 'household';
}

function formatNowLocal() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function normalizeMemberDoc(raw = {}, fallbackPid = '') {
  const pid = normalizePid(raw.pid || raw.PID || fallbackPid);
  const fid = String(raw.fid || raw.FID || '').trim();
  const phone = String(raw.phone || raw['전화번호'] || raw['연락처'] || '').trim();
  const roleTitle = String(raw.roleTitle || raw['직책'] || '').trim();
  const note = String(raw.note || raw['참고'] || '').trim();
  const isDeleted = Boolean(raw.isDeleted) || note.includes('[말소/전출 처리]');

  return {
    pid,
    PID: pid,
    fid,
    FID: fid,
    name: String(raw.name || raw['이름'] || '').trim(),
    '이름': String(raw.name || raw['이름'] || '').trim(),
    baptismName: String(raw.baptismName || raw['세례명'] || '').trim(),
    '세례명': String(raw.baptismName || raw['세례명'] || '').trim(),
    phone,
    '전화번호': phone,
    phoneNormalized: normalizeDigits(phone),
    email: String(raw.email || '').trim(),
    address: String(raw.address || '').trim(),
    city: String(raw.city || '').trim(),
    zipcode: String(raw.zipcode || '').trim(),
    district: String(raw.district || raw['구역'] || '').trim(),
    '구역': String(raw.district || raw['구역'] || '').trim(),
    subdistrict: String(raw.subdistrict || raw['반'] || '').trim(),
    '반': String(raw.subdistrict || raw['반'] || '').trim(),
    groupName: String(raw.groupName || raw['단체명'] || '').trim(),
    '단체명': String(raw.groupName || raw['단체명'] || '').trim(),
    attendance: String(raw.attendance || raw['구역참가'] || '').trim(),
    '구역참가': String(raw.attendance || raw['구역참가'] || '').trim(),
    note,
    '참고': note,
    roleTitle,
    '직책': roleTitle,
    isDeleted
  };
}

async function generateNextId(collectionName, prefix, padLen = 4) {
  const snap = await getDocs(collection(db, collectionName));
  let maxNum = 0;
  snap.forEach((docSnap) => {
    const raw = String(docSnap.id || '').trim();
    const m = raw.match(/(\d+)$/);
    if (m) {
      const n = Number(m[1]);
      if (n > maxNum) maxNum = n;
    }
  });
  return `${prefix}${String(maxNum + 1).padStart(padLen, '0')}`;
}

async function getCurrentUserProfile() {
  const user = auth.currentUser;
  if (!user) return null;
  const snap = await getDoc(doc(db, COLLECTIONS.users, user.uid));
  const data = snap.exists() ? snap.data() : {};
  return {
    uid: user.uid,
    email: user.email || '',
    role: String(data.role || '').trim(),
    memberPid: normalizePid(data.memberPid),
    district: String(data.district || '').trim(),
    subdistrict: String(data.subdistrict || '').trim(),
    active: data.active !== false
  };
}

function assertAdminProfile(profile) {
  if (!profile || !profile.active || profile.role !== 'admin') {
    throw new Error('관리자 권한이 필요합니다.');
  }
}

export const ParishApi = {
  onAuthChange: (cb) => onAuthStateChanged(auth, cb),

  signIn: async (email, password) => {
    const cred = await signInWithEmailAndPassword(auth, String(email).trim(), String(password));
    const profile = await getCurrentUserProfile();
    if (!profile || !profile.active) {
      await signOut(auth);
      throw new Error('비활성화된 계정입니다. 관리자에게 문의하세요.');
    }
    return profile;
  },

  signOut: () => signOut(auth),

  getCurrentProfile: getCurrentUserProfile,

  getMembers: async () => {
    const snap = await getDocs(collection(db, COLLECTIONS.members));
    const list = [];
    snap.forEach((docSnap) => {
      list.push(normalizeMemberDoc(docSnap.data(), docSnap.id));
    });
    return list;
  },

  addMember: async (payload) => {
    const name = String((payload && (payload.name || payload['이름'])) || '').trim();
    if (!name) return { success: false, message: '이름은 필수 입력 항목입니다.' };

    const normalized = normalizeMemberDoc(payload);
    const pid = normalized.pid || await generateNextId(COLLECTIONS.members, 'P', 4);
    const fid = normalized.fid || await generateNextId(COLLECTIONS.households, 'FID-', 4);

    const memberRecord = {
      ...normalized,
      pid,
      fid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };

    const batch = writeBatch(db);
    batch.set(doc(db, COLLECTIONS.members, pid), memberRecord);
    batch.set(doc(db, COLLECTIONS.households, fid), {
      fid,
      district: memberRecord.district,
      subdistrict: memberRecord.subdistrict,
      address: memberRecord.address,
      city: memberRecord.city,
      zipcode: memberRecord.zipcode,
      updatedAt: serverTimestamp()
    }, { merge: true });
    await batch.commit();

    return { success: true, message: `신규 신자(${name}, ${pid})가 등록되었습니다.`, data: memberRecord };
  },

  addHouseholdMembers: async (payload) => {
    const primaryRaw = (payload && payload.primary) || {};
    const companionsRaw = Array.isArray(payload && payload.companions) ? payload.companions : [];
    const primary = normalizeMemberDoc(primaryRaw);
    if (!primary.name) return { success: false, message: '대표 신자 이름은 필수 입력 항목입니다.' };

    const fid = primary.fid || await generateNextId(COLLECTIONS.households, 'FID-', 4);
    const candidates = [primary].concat(
      companionsRaw
        .map((c) => normalizeMemberDoc(c))
        .filter((c) => c.name !== '')
    );

    const existingSnap = await getDocs(collection(db, COLLECTIONS.members));
    const existingKeys = new Set();
    let maxPidNum = 0;
    existingSnap.forEach((docSnap) => {
      const m = docSnap.data() || {};
      const mPid = normalizePid(m.pid || docSnap.id);
      const match = mPid.match(/(\d+)$/);
      if (match && Number(match[1]) > maxPidNum) maxPidNum = Number(match[1]);
      const pNorm = normalizeDigits(m.phoneNormalized || m.phone);
      if (m.name && pNorm) existingKeys.add(`${String(m.name).trim()}__${pNorm}`);
    });

    const batch = writeBatch(db);
    const created = [];
    const skipped = [];

    batch.set(doc(db, COLLECTIONS.households, fid), {
      fid,
      district: primary.district,
      subdistrict: primary.subdistrict,
      address: primary.address,
      city: primary.city,
      zipcode: primary.zipcode,
      updatedAt: serverTimestamp()
    }, { merge: true });

    for (const person of candidates) {
      const personPhone = person.phone || primary.phone;
      const personPhoneNorm = normalizeDigits(personPhone);
      const dedupKey = `${person.name}__${personPhoneNorm}`;
      if (personPhoneNorm && existingKeys.has(dedupKey)) {
        skipped.push(person.name);
        continue;
      }

      maxPidNum += 1;
      const pid = `P${String(maxPidNum).padStart(4, '0')}`;
      const record = {
        ...person,
        pid,
        fid,
        phone: personPhone,
        phoneNormalized: personPhoneNorm,
        address: person.address || primary.address,
        city: person.city || primary.city,
        zipcode: person.zipcode || primary.zipcode,
        district: person.district || primary.district,
        subdistrict: person.subdistrict || primary.subdistrict,
        groupName: person.groupName || primary.groupName,
        isDeleted: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };
      batch.set(doc(db, COLLECTIONS.members, pid), record);
      created.push(record);
    }

    if (!created.length) {
      return { success: false, message: '중복된 신자만 포함되어 등록된 인원이 없습니다.', skipped };
    }

    await batch.commit();
    return {
      success: true,
      FID: fid,
      count: created.length,
      skipped,
      data: created,
      message: skipped.length
        ? `${fid} 세대로 ${created.length}명 등록 완료 (중복 제외: ${skipped.join(', ')})`
        : `${fid} 세대로 총 ${created.length}명이 등록되었습니다.`
    };
  },

  updateMember: async (payload) => {
    const pid = normalizePid(payload && (payload.pid || payload.PID));
    if (!pid) return { success: false, message: '수정할 신자 PID가 없습니다.' };

    const normalized = normalizeMemberDoc(payload, pid);
    const ref = doc(db, COLLECTIONS.members, pid);
    const snap = await getDoc(ref);
    if (!snap.exists()) return { success: false, message: `PID ${pid} 신자를 찾을 수 없습니다.` };

    const prev = snap.data() || {};
    const merged = {
      ...prev,
      ...normalized,
      pid,
      phoneNormalized: normalizeDigits(normalized.phone || prev.phone || ''),
      updatedAt: serverTimestamp()
    };
    await setDoc(ref, merged, { merge: true });
    return { success: true, message: '신자 정보가 수정되었습니다.', data: normalizeMemberDoc(merged, pid) };
  },

  deleteMember: async (payload) => {
    const pid = normalizePid(payload && (payload.pid || payload.PID));
    if (!pid) return { success: false, message: '처리할 PID가 없습니다.' };

    const ref = doc(db, COLLECTIONS.members, pid);
    const snap = await getDoc(ref);
    if (!snap.exists()) return { success: false, message: `PID ${pid} 신자를 찾을 수 없습니다.` };

    const prevNote = String((snap.data() && snap.data().note) || '').trim();
    const tag = `[말소/전출 처리 ${formatNowLocal()}]`;
    const nextNote = prevNote.includes('[말소/전출 처리]') ? prevNote : (prevNote ? `${prevNote} ${tag}` : tag);

    await updateDoc(ref, {
      note: nextNote,
      isDeleted: true,
      updatedAt: serverTimestamp()
    });
    return { success: true, message: '[말소/전출 처리]가 완료되었습니다.' };
  },

  hardDeleteMember: async (payload) => {
    const profile = await getCurrentUserProfile();
    assertAdminProfile(profile);

    const pid = normalizePid(payload && (payload.pid || payload.PID));
    if (!pid) return { success: false, message: '삭제할 신자 PID가 없습니다.' };

    await deleteDoc(doc(db, COLLECTIONS.members, pid));

    const logsSnap = await getDocs(query(collection(db, COLLECTIONS.giftLogs), where('pid', '==', pid)));
    const batch = writeBatch(db);
    logsSnap.forEach((d) => batch.delete(d.ref));
    if (!logsSnap.empty) await batch.commit();

    return { success: true, PID: pid, message: `PID ${pid} 신자가 완전히 삭제되었습니다.` };
  },

  getGiftProjectData: async () => {
    const [pSnap, lSnap] = await Promise.all([
      getDocs(collection(db, COLLECTIONS.giftProjects)),
      getDocs(collection(db, COLLECTIONS.giftLogs))
    ]);

    const projects = [];
    pSnap.forEach((docSnap) => {
      const item = docSnap.data() || {};
      const mode = resolveDistributionMode(item);
      projects.push({
        projectId: item.projectId || docSnap.id,
        projectName: String(item.projectName || '').trim(),
        description: String(item.description || '').trim(),
        status: String(item.status || '진행중').trim(),
        distributionMode: mode,
        perPersonQty: mode === 'individual' ? Math.max(1, Number(item.perPersonQty) || 1) : 0,
        perHouseholdQty: mode === 'household' ? 1 : 0
      });
    });

    const logsByProject = {};
    lSnap.forEach((docSnap) => {
      const rec = docSnap.data() || {};
      const prjId = String(rec.projectId || '').trim();
      const pid = normalizePid(rec.pid || rec.PID);
      if (!prjId || !pid) return;
      if (!logsByProject[prjId]) logsByProject[prjId] = {};
      logsByProject[prjId][pid] = {
        logId: docSnap.id,
        projectId: prjId,
        PID: pid,
        status: String(rec.status || '미수령').trim(),
        quantity: Number(rec.quantity) || 0,
        receivedAt: String(rec.receivedAt || ''),
        note: String(rec.note || '')
      };
    });

    return { success: true, projects, logsByProject };
  },

  saveGiftProject: async (payload) => {
    const profile = await getCurrentUserProfile();
    assertAdminProfile(profile);

    const name = String((payload && payload.projectName) || '').trim();
    if (!name) return { success: false, message: '프로젝트명을 입력해 주세요.' };

    const mode = resolveDistributionMode(payload);
    const projectId = String((payload && payload.projectId) || '').trim() || `PRJ-${Date.now()}`;
    const record = {
      projectId,
      projectName: name,
      description: String((payload && payload.description) || '').trim(),
      status: String((payload && payload.status) || '진행중').trim(),
      distributionMode: mode,
      perPersonQty: mode === 'individual' ? Math.max(1, Number(payload && payload.perPersonQty) || 1) : 0,
      perHouseholdQty: mode === 'household' ? 1 : 0,
      updatedAt: serverTimestamp()
    };

    await setDoc(doc(db, COLLECTIONS.giftProjects, projectId), record, { merge: true });

    let addedCount = 0;
    if (payload && payload.initAllMembers) {
      const initRes = await ParishApi.initProjectMembers(projectId);
      addedCount = initRes.addedCount || 0;
    }

    return {
      success: true,
      addedCount,
      project: record,
      message: addedCount > 0 ? `프로젝트가 저장되고 ${addedCount}명이 '미수령'으로 세팅되었습니다.` : '프로젝트가 저장되었습니다.'
    };
  },

  initProjectMembers: async (projectId) => {
    const prjId = String(projectId || '').trim();
    if (!prjId) return { success: false, message: '프로젝트 ID가 없습니다.' };

    const [membersSnap, logsSnap] = await Promise.all([
      getDocs(collection(db, COLLECTIONS.members)),
      getDocs(query(collection(db, COLLECTIONS.giftLogs), where('projectId', '==', prjId)))
    ]);

    const existingPids = new Set();
    logsSnap.forEach((d) => existingPids.add(normalizePid((d.data() && d.data().pid) || '')));

    const batch = writeBatch(db);
    let addedCount = 0;
    membersSnap.forEach((docSnap) => {
      const m = normalizeMemberDoc(docSnap.data(), docSnap.id);
      if (m.isDeleted || !m.pid || existingPids.has(m.pid)) return;
      const logId = `${prjId}_${m.pid}`;
      batch.set(doc(db, COLLECTIONS.giftLogs, logId), {
        logId,
        projectId: prjId,
        pid: m.pid,
        fid: m.fid,
        status: '미수령',
        quantity: 0,
        receivedAt: '',
        note: '',
        updatedAt: serverTimestamp()
      });
      addedCount += 1;
    });

    if (addedCount > 0) await batch.commit();
    return { success: true, addedCount, message: `누락 신자 ${addedCount}명이 '미수령'으로 세팅되었습니다.` };
  },

  saveGiftRecord: async (payload) => {
    const projectId = String((payload && payload.projectId) || '').trim();
    const pid = normalizePid(payload && (payload.pid || payload.PID));
    if (!projectId || !pid) return { success: false, message: '프로젝트 ID와 PID가 필요합니다.' };

    const requestedStatus = String((payload && payload.status) || '미수령').trim() === '완료' ? '완료' : '미수령';
    const profile = await getCurrentUserProfile();

    const prjSnap = await getDoc(doc(db, COLLECTIONS.giftProjects, projectId));
    const project = prjSnap.exists() ? prjSnap.data() : {};
    const mode = resolveDistributionMode(project);

    const memberSnap = await getDoc(doc(db, COLLECTIONS.members, pid));
    const member = memberSnap.exists() ? normalizeMemberDoc(memberSnap.data(), pid) : { pid, fid: '', name: pid };
    const householdKey = getHouseholdKey(member, pid);

    const logRef = doc(db, COLLECTIONS.giftLogs, `${projectId}_${pid}`);

    const savedRecord = await runTransaction(db, async (tx) => {
      if (mode === 'household' && requestedStatus === '완료') {
        const sameProjectLogs = await getDocs(
          query(collection(db, COLLECTIONS.giftLogs), where('projectId', '==', projectId))
        );
        for (const d of sameProjectLogs.docs) {
          const data = d.data() || {};
          const otherPid = normalizePid(data.pid);
          if (otherPid !== pid && data.status === '완료') {
            const otherKey = String(data.fid || '').trim() || `__PID_${otherPid}`;
            if (otherKey === householdKey) {
              throw new Error(`가정당 1개 지급 프로젝트입니다. 이미 ${otherPid} 세대에서 수령했습니다.`);
            }
          }
        }
      }

      const quantity = requestedStatus === '완료'
        ? (mode === 'household' ? 1 : Math.max(1, Number(payload.quantity) || Number(project.perPersonQty) || 1))
        : 0;
      const receivedAt = requestedStatus === '완료' ? (String(payload.receivedAt || '').trim() || formatNowLocal()) : '';

      const record = {
        logId: `${projectId}_${pid}`,
        projectId,
        pid,
        fid: member.fid || '',
        status: requestedStatus,
        quantity,
        receivedAt,
        note: String(payload.note || '').trim(),
        updatedBy: profile ? profile.uid : '',
        updatedAt: serverTimestamp()
      };
      tx.set(logRef, record, { merge: true });
      return record;
    });

    return {
      success: true,
      message: '선물수령 기록이 저장되었습니다.',
      record: { ...savedRecord, PID: pid, FID: member.fid || '', distributionMode: mode }
    };
  },

  getLeaderAssignments: async () => {
    const members = await ParishApi.getMembers();
    const leaders = members
      .filter((m) => !m.isDeleted && (m.roleTitle.includes('구역장') || m.roleTitle.includes('반장')))
      .sort((a, b) =>
        a.district.localeCompare(b.district, 'ko')
        || a.subdistrict.localeCompare(b.subdistrict, 'ko')
        || a.name.localeCompare(b.name, 'ko')
      );
    return { success: true, leaders };
  },

  saveLeaderAssignments: async (payload) => {
    const profile = await getCurrentUserProfile();
    assertAdminProfile(profile);

    const pid = normalizePid(payload && (payload.pid || payload.PID));
    const roleTitle = String((payload && (payload.roleTitle || payload['직책'])) || '').trim();
    const district = String((payload && (payload.district || payload['구역'])) || '').trim();
    const subdistrict = roleTitle === '구역장' ? '' : String((payload && (payload.subdistrict || payload['반'])) || '').trim();

    if (!pid) return { success: false, message: '대상 신자 PID가 필요합니다.' };

    const updateFields = { roleTitle, updatedAt: serverTimestamp() };
    if (district) updateFields.district = district;
    updateFields.subdistrict = subdistrict;

    await updateDoc(doc(db, COLLECTIONS.members, pid), updateFields);
    return {
      success: true,
      message: roleTitle ? `PID ${pid} 신자가 '${roleTitle}'으로 임명/수정되었습니다.` : `PID ${pid} 직책이 해제되었습니다.`
    };
  },

  getScopedRosterForLeader: async (projectId = '') => {
    const profile = await getCurrentUserProfile();
    if (!profile || !profile.active) {
      return { success: false, message: '로그인 정보가 없습니다.' };
    }

    const [allMembers, giftData] = await Promise.all([
      ParishApi.getMembers(),
      ParishApi.getGiftProjectData()
    ]);

    const activeMembers = allMembers.filter((m) => !m.isDeleted);
    let scoped = [];
    let scopeText = '';

    if (profile.role === 'admin') {
      scoped = activeMembers;
      scopeText = '전체 본당 (관리자)';
    } else if (profile.role === 'district_leader' && profile.district) {
      scoped = activeMembers.filter((m) => m.district === profile.district);
      scopeText = `${profile.district}구역 전체`;
    } else if (profile.role === 'subdistrict_leader' && profile.district && profile.subdistrict) {
      scoped = activeMembers.filter((m) => m.district === profile.district && m.subdistrict === profile.subdistrict);
      scopeText = `${profile.district}구역 ${profile.subdistrict}반`;
    } else {
      scoped = activeMembers.filter((m) => m.pid === profile.memberPid);
      scopeText = '본인 세대';
    }

    const projects = giftData.projects || [];
    const activeProject = (projectId && projects.find((p) => p.projectId === projectId))
      || projects.find((p) => p.status === '진행중')
      || projects[0]
      || null;

    const mode = resolveDistributionMode(activeProject);
    const logsMap = activeProject ? (giftData.logsByProject[activeProject.projectId] || {}) : {};

    const householdKeys = new Set();
    const receivedHouseholdKeys = new Set();
    let receivedPersonCount = 0;
    let receivedTotalQty = 0;

    const mappedMembers = scoped.map((m) => {
      const hKey = getHouseholdKey(m, m.pid);
      householdKeys.add(hKey);
      const log = logsMap[m.pid] || {};
      const isDone = log.status === '완료';
      if (isDone) {
        receivedHouseholdKeys.add(hKey);
        receivedPersonCount += 1;
        receivedTotalQty += mode === 'household' ? 1 : Math.max(1, Number(log.quantity) || 1);
      }
      return {
        ...m,
        '달력수령': isDone ? '수령완료' : '미수령'
      };
    });

    if (mode === 'household') receivedTotalQty = receivedHouseholdKeys.size;

    return {
      success: true,
      leaderInfo: {
        PID: profile.memberPid,
        '이름': profile.email || profile.memberPid,
        '직책': profile.role,
        '소속범위': scopeText,
        district: profile.district,
        subdistrict: profile.subdistrict
      },
      activeProject,
      householdSummary: {
        distributionMode: mode,
        totalHouseholds: householdKeys.size,
        receivedHouseholds: receivedHouseholdKeys.size,
        receivedPersonCount,
        perHouseholdQty: mode === 'household' ? 1 : 0,
        receivedTotalQty
      },
      members: mappedMembers
    };
  },

  toggleHouseholdGiftForLeader: async ({ projectId, pid, nextStatus }) => {
    const status = String(nextStatus || '').trim() === '완료' ? '완료' : '미수령';
    return ParishApi.saveGiftRecord({
      projectId,
      pid,
      status,
      quantity: status === '완료' ? 1 : 0,
      receivedAt: status === '완료' ? formatNowLocal() : '',
      note: '구역·반장 간편 모드 처리'
    });
  },

  /* ---------------- 반모임 출석 API ---------------- */

  listMeetings: async ({ district = '', subdistrict = '' } = {}) => {
    const snap = await getDocs(collection(db, COLLECTIONS.meetings));
    const list = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data() || {};
      if (district && String(d.district || '') !== district) return;
      if (subdistrict && String(d.subdistrict || '') !== subdistrict) return;
      list.push({ meetingId: docSnap.id, ...d });
    });
    list.sort((a, b) => String(b.meetingDate || '').localeCompare(String(a.meetingDate || '')));
    return list;
  },

  createMeeting: async ({ district, subdistrict, title, meetingDate }) => {
    const profile = await getCurrentUserProfile();
    if (!profile) throw new Error('로그인이 필요합니다.');
    const meetingId = `MTG-${Date.now()}`;
    const record = {
      meetingId,
      district: String(district || profile.district || '').trim(),
      subdistrict: String(subdistrict || profile.subdistrict || '').trim(),
      title: String(title || '정기 반모임').trim(),
      meetingDate: String(meetingDate || formatNowLocal().slice(0, 10)).trim(),
      createdBy: profile.uid,
      createdAt: serverTimestamp()
    };
    await setDoc(doc(db, COLLECTIONS.meetings, meetingId), record);
    return { success: true, meeting: record };
  },

  getAttendanceByMeeting: async (meetingId) => {
    if (!meetingId) return {};
    const snap = await getDocs(
      query(collection(db, COLLECTIONS.attendance), where('meetingId', '==', String(meetingId)))
    );
    const map = {};
    snap.forEach((docSnap) => {
      const d = docSnap.data() || {};
      if (d.pid) map[d.pid] = d;
    });
    return map;
  },

  saveAttendanceBulk: async (meetingId, records = []) => {
    const profile = await getCurrentUserProfile();
    if (!profile) throw new Error('로그인이 필요합니다.');
    const batch = writeBatch(db);
    records.forEach((r) => {
      const pid = normalizePid(r.pid);
      if (!pid) return;
      const attId = `${meetingId}_${pid}`;
      batch.set(doc(db, COLLECTIONS.attendance, attId), {
        attId,
        meetingId,
        pid,
        fid: String(r.fid || '').trim(),
        status: r.status || 'present',
        note: String(r.note || '').trim(),
        updatedBy: profile.uid,
        updatedAt: serverTimestamp()
      }, { merge: true });
    });
    await batch.commit();
    return { success: true, count: records.length };
  }
};
