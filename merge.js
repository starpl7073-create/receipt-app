// 길어서 나눠 찍은 영수증 이어 붙이기 (2026-12-16)
// 윗부분 사진의 끝 글줄들과 아랫부분 사진의 첫 글줄들이 같으면(겹쳐 찍힌 부분) 한 영수증으로 보고,
// 겹친 줄은 한 번만 남겨 이어 붙인다. 금액은 줄마다 어긋나 읽히는 일이 많아 글자(낱말)만으로 맞춘다.
'use strict';
const Merge = (() => {
  const label = l => (l || '').toLowerCase().replace(/[^a-z가-힣ぁ-んァ-ン一-龥]/g, '');
  function lev(a, b) {
    if (a === b) return 0; const m = a.length, n = b.length; if (!m || !n) return Math.max(m, n);
    let p = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) { const q = [i]; for (let j = 1; j <= n; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = q; }
    return p[n];
  }
  const same = (a, b) => a.length >= 2 && b.length >= 2 && lev(a, b) <= Math.max(1, Math.floor(Math.min(a.length, b.length) * 0.2));
  // 겹친 부분을 찾으면 아랫부분 사진에서 이어 붙일 첫 줄 번호, 못 찾으면 -1
  // 조건: 낱말이 있는 줄 3개 이상이 같은 순서로 겹치고(윗사진 끝 ↔ 아랫사진 처음), 그 낱말들이 영수증마다 흔한 머리말만은 아님
  function cut(aTexts, bTexts) {
    const A = aTexts.map((t, i) => [label(t), i]).filter(x => x[0].length >= 2).slice(-60);   // 많이 겹쳐 찍어도 찾게 60줄까지
    const B = bTexts.map((t, i) => [label(t), i]).filter(x => x[0].length >= 2).slice(0, 60);
    let best = null;
    for (let sa = 0; sa <= 2; sa++)   // 윗사진 맨 끝 1~2줄은 잘려서 읽혔을 수 있음
      for (let sb = 0; sb <= 2; sb++) {   // 아랫사진 맨 위 1~2줄도
        const Ae = A.slice(0, A.length - sa);
        for (let m = Math.min(Ae.length, B.length - sb); m >= 3; m--) {
          let ok = true;
          for (let k = 0; k < m && ok; k++) ok = same(Ae[Ae.length - m + k][0], B[sb + k][0]);
          if (ok) { if (!best || m > best.m) best = { m, at: B[sb + m - 1][1] + 1 }; break; }
        }
      }
    if (!best) return -1;
    const words = new Set(B.slice(0, best.m).map(x => x[0]));
    if (words.size < 3) return -1;   // 같은 낱말 반복(구분선 등)만 겹친 것은 아님
    return best.at;
  }
  // 이어 붙인 글줄 (겹친 부분은 윗사진 쪽 글을 씀: 금액이 같은 줄에 바로 붙어 있는 경우가 많음)
  function join(aTexts, bTexts) {
    const c = cut(aTexts, bTexts);
    return c < 0 ? null : aTexts.concat(bTexts.slice(c));
  }
  return { cut, join, label };
})();
if (typeof module !== 'undefined') module.exports = Merge;
