// 통합 대기함 미리보기용 가짜 window.claude(db·comments). window.FIXTURE를 읽는다. 발행하지 않는다
(function(){
  var F = window.FIXTURE, now = new Date().toISOString();
  F.live.router.beatAt = now; F.live.sessions.updatedAt = now;
  function snap(col){ var o = F[col]||{}; return { docs: Object.keys(o).map(function(id){ return { id:id, exists:true, data:function(){ return JSON.parse(JSON.stringify(o[id])); } }; }) }; }
  var db = {
    collection: function(c){ return { onSnapshot: function(cb){ setTimeout(function(){ cb(snap(c)); }, 0); return function(){}; } }; },
    doc: function(p){ return { set: function(){ return Promise.resolve(); }, update: function(){ return Promise.resolve(); } }; }
  };
  window.claude = { use: function(n){ if (n==='db') return Promise.resolve(db); if (n==='comments') return Promise.resolve({ canSendToClaude: function(){ return Promise.resolve('available'); } }); return Promise.resolve(null); } };
})();
