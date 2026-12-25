/* Chamada por voz no painel da TV (ADR-557). Arquivo do próprio site (a CSP não aceita script inline).
 * O navegador só fala depois de um gesto: o botão "Ativar a voz" fica até alguém tocar nele (uma vez por abertura).
 * A cada N segundos busca a mesma página, troca o #tela e, quando a chamada muda (senha, hora ou nova repetição), fala. */
(function () {
  'use strict';
  var falar = 'speechSynthesis' in window;
  var ativa = false;
  var chave = null;
  var btn = document.getElementById('ativarVoz');
  function tela() { return document.getElementById('tela'); }
  function voz() {
    var vs = window.speechSynthesis.getVoices() || [];
    return vs.find(function (v) { return /^pt-BR/i.test(v.lang); }) || vs.find(function (v) { return /^pt/i.test(v.lang); }) || null;
  }
  function dizer(texto) {
    if (!falar || !ativa || !texto) return;
    window.speechSynthesis.cancel();
    for (var i = 0; i < 2; i++) {   // fala duas vezes, como o chamador da recepção
      var u = new SpeechSynthesisUtterance(texto);
      u.lang = 'pt-BR'; u.rate = 0.9;
      var v = voz(); if (v) u.voice = v;
      window.speechSynthesis.speak(u);
    }
  }
  function conferir() {
    var t = tela(); if (!t) return;
    var k = t.getAttribute('data-chave') || '';
    if (chave !== null && k && k !== chave) dizer(t.getAttribute('data-falar'));
    chave = k;
  }
  if (btn) {
    if (!falar) { btn.textContent = 'Este navegador não fala'; btn.disabled = true; }
    btn.addEventListener('click', function () {
      ativa = true; btn.remove();
      dizer('Voz ativada');
    });
  }
  conferir();
  var seg = Number((tela() && tela().getAttribute('data-atualiza')) || 6);
  setInterval(function () {
    fetch(location.href, { cache: 'no-store', credentials: 'omit' }).then(function (r) {
      if (!r.ok) throw new Error(String(r.status));
      return r.text();
    }).then(function (h) {
      var novo = new DOMParser().parseFromString(h, 'text/html').getElementById('tela');
      var t = tela();
      if (!novo || !t) { location.reload(); return; }
      t.replaceWith(novo);
      conferir();
    }).catch(function () { /* sem rede: tenta de novo no próximo ciclo */ });
  }, seg * 1000);
})();
