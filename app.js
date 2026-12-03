'use strict';
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const FAIXA_TXT = { boa: 'Atingiu', media: 'Perto da meta', baixa: 'Abaixo da meta', sem: 'Sem meta' };
const COR = { boa: '#1f8a4c', media: '#c48a12', baixa: '#b83a3a', sem: '#8a948a', meta: '#cfd8c8' };
const pad = n => String(n).padStart(2, '0');
const hoje = new Date(), MES_ATUAL = hoje.getFullYear() + '-' + pad(hoje.getMonth() + 1);
const S = { me: null, cfg: {}, view: 'painel', mes: MES_ATUAL, rep: null, modo: 'mensal', ano: hoje.getFullYear(), relMes: MES_ATUAL, relAno: hoje.getFullYear() };

/* ---------- utilidades ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = n => (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const brlCurto = n => { n = Number(n) || 0; return n >= 1e6 ? 'R$ ' + (n / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi' : n >= 1e3 ? 'R$ ' + (n / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 0 }) + ' mil' : brl(n); };
const pctTxt = p => p == null ? '—' : p.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
const mesNome = m => `${MESES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const proxMes = (m, n) => { const [y, mm] = m.split('-').map(Number), d = new Date(y, mm - 1 + n, 1); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
function faixa(p) { if (p == null) return 'sem'; return p >= Number(S.cfg.faixa_boa || 100) ? 'boa' : p >= Number(S.cfg.faixa_media || 80) ? 'media' : 'baixa'; }
const selo = p => `<span class="selo f-${faixa(p)}">${FAIXA_TXT[faixa(p)]}</span>`;
const pctSpan = p => `<span class="pct f-${faixa(p)}">${pctTxt(p)}</span>`;
const progresso = p => `<div class="progresso f-${faixa(p)}" title="${pctTxt(p)} da meta"><i style="width:${Math.min(100, (p || 0) / 1.2).toFixed(1)}%"></i><span class="marca100" style="left:${(100 / 1.2).toFixed(1)}%"></span></div>`;
function toast(msg, erro) { const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (erro ? ' err' : ''); t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => t.hidden = true, erro ? 5000 : 2500); }
async function api(method, url, body, raw) {
  const opt = { method, headers: {} };
  if (raw) { opt.body = raw; opt.headers['Content-Type'] = raw.type; }
  else if (body !== undefined) { opt.body = JSON.stringify(body); opt.headers['Content-Type'] = 'application/json'; }
  let r;
  try { r = await fetch(url, opt); } catch { throw new Error('Sem conexão com o servidor. Verifique a internet e tente de novo.'); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && url !== '/api/login') { mostrarLogin(); throw new Error(j.erro || 'Faça login.'); }
  if (!r.ok) throw new Error(j.erro || 'Erro ao comunicar com o servidor.');
  return j;
}
const tenta = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); } };
const navMes = (act, m) => `<button class="btn sm" data-act="${act}" data-d="-1" aria-label="Mês anterior">‹</button><h2>${mesNome(m)}</h2><button class="btn sm" data-act="${act}" data-d="1" aria-label="Próximo mês">›</button>`;
const navAno = (act, a) => `<button class="btn sm" data-act="${act}" data-d="-1" aria-label="Ano anterior">‹</button><h2>${a}</h2><button class="btn sm" data-act="${act}" data-d="1" aria-label="Próximo ano">›</button>`;

/* ---------- gráfico de barras: meta (clara) e realizado (cor da faixa), com o % em cima ---------- */
function grafico(itens, { altura = 260 } = {}) {
  if (!itens.length || !itens.some(i => i.meta || i.realizado)) return '<div class="empty">Sem valores lançados para mostrar no gráfico.</div>';
  const W = 1100, H = altura, topo = 26, base = H - 40, esq = 70, dir = 10;
  const max = Math.max(1, ...itens.flatMap(i => [i.meta || 0, i.realizado || 0])) * 1.08;
  const passo = (W - esq - dir) / itens.length, bw = Math.min(30, passo / 3), y = v => base - (v / max) * (base - topo);
  let grade = '';
  for (let k = 0; k <= 4; k++) {
    const v = max / 4 * k, yy = y(v);
    grade += `<line x1="${esq}" x2="${W - dir}" y1="${yy}" y2="${yy}" stroke="#e3e7dd"/><text x="${esq - 6}" y="${yy + 4}" text-anchor="end" font-size="11" fill="#5b6458">${esc(brlCurto(v))}</text>`;
  }
  const barras = itens.map((it, i) => {
    const cx = esq + passo * i + passo / 2, f = faixa(it.pct), m = it.meta || 0, r = it.realizado || 0;
    return `<g><title>${esc(it.rotulo)}: meta ${brl(m)}, realizado ${brl(r)} (${pctTxt(it.pct)})</title>
      <rect x="${cx - bw - 2}" y="${y(m)}" width="${bw}" height="${base - y(m)}" fill="${COR.meta}" rx="2"/>
      <rect x="${cx + 2}" y="${y(r)}" width="${bw}" height="${base - y(r)}" fill="${COR[f]}" rx="2"/>
      ${m || r ? `<text x="${cx}" y="${Math.min(y(m), y(r)) - 6}" text-anchor="middle" font-size="12" font-weight="700" fill="${COR[f]}">${pctTxt(it.pct)}</text>` : ''}
      <text x="${cx}" y="${base + 16}" text-anchor="middle" font-size="12" fill="#18211a">${esc(it.rotulo.length > 14 ? it.rotulo.slice(0, 13) + '…' : it.rotulo)}</text></g>`;
  }).join('');
  return `<div class="grafico"><div class="table-wrap"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfico de meta e realizado" style="min-width:640px">${grade}
    <line x1="${esq}" x2="${W - dir}" y1="${base}" y2="${base}" stroke="#9aa39a"/>${barras}</svg></div>
    <div class="legenda"><span><i style="background:${COR.meta}"></i>Meta</span><span><i style="background:${COR.boa}"></i>Realizado: atingiu (${esc(S.cfg.faixa_boa || 100)}% ou mais)</span>
    <span><i style="background:${COR.media}"></i>perto (${esc(S.cfg.faixa_media || 80)}% a ${esc(S.cfg.faixa_boa || 100)}%)</span><span><i style="background:${COR.baixa}"></i>abaixo de ${esc(S.cfg.faixa_media || 80)}%</span></div></div>`;
}

/* ---------- login ---------- */
function marca(m) {
  const temLogo = !!(m && (m.logo === true || m.logo));
  for (const id of ['#login-logo', '#top-logo']) { const im = $(id); im.hidden = !temLogo; if (temLogo) im.src = '/logo?v=' + Date.now(); }
  $('#top-nome').hidden = temLogo; $('#login-nome').hidden = temLogo;
}
function mostrarLogin() {
  $('#tela-app').hidden = true; $('#tela-login').hidden = false; $('#l-senha').value = '';
  fetch('/api/marca').then(r => r.json()).then(marca).catch(() => { });
  fetch('/api/usuarios-login').then(r => r.json()).then(us => { $('#l-user').innerHTML = us.map(u => `<option value="${esc(u.login)}">${esc(u.nome)}</option>`).join(''); }).catch(() => { });
  $('#l-senha').focus();
}
$('#f-login').addEventListener('submit', async e => {
  e.preventDefault(); $('#l-erro').hidden = true;
  try { S.me = await api('POST', '/api/login', { login: $('#l-user').value, senha: $('#l-senha').value }); await iniciar(); }
  catch (er) { $('#l-erro').textContent = er.message; $('#l-erro').hidden = false; }
});
async function iniciar() {
  S.cfg = await api('GET', '/api/config'); marca(S.cfg);
  $('#tela-login').hidden = true; $('#tela-app').hidden = false; $('#u-nome').textContent = S.me.nome;
  if (S.me.trocar_senha) abrirSenha(true);
  render();
}
function abrirSenha(obrig) {
  ['#s-atual', '#s-nova', '#s-conf'].forEach(s => $(s).value = ''); $('#s-erro').hidden = true;
  $('#senha-aviso').hidden = !obrig; $('#senha-fechar').hidden = !!obrig; $('#ov-senha').hidden = false; $('#s-atual').focus();
}
$('#f-senha').addEventListener('submit', async e => {
  e.preventDefault();
  const erro = m => { $('#s-erro').textContent = m; $('#s-erro').hidden = false; };
  if ($('#s-nova').value !== $('#s-conf').value) return erro('As duas senhas novas não são iguais.');
  try { await api('POST', '/api/senha', { atual: $('#s-atual').value, nova: $('#s-nova').value }); $('#ov-senha').hidden = true; toast('Senha alterada'); } catch (er) { erro(er.message); }
});

/* ---------- render ---------- */
const VIEWS = {}, AFTER = {};
let seq = 0;
async function render() {
  if (!S.me) return;
  const n = ++seq;
  document.querySelectorAll('.tab').forEach(t => t.setAttribute('aria-current', t.dataset.view === S.view ? 'page' : 'false'));
  try { const html = await VIEWS[S.view](); if (n !== seq) return; $('#view').innerHTML = html; AFTER[S.view]?.(); }
  catch (e) { toast(e.message, true); }
}

/* ---------- painel da equipe ---------- */
VIEWS.painel = async () => {
  const Q = await api('GET', '/api/mes/' + S.mes), t = Q.total;
  const ord = [...Q.representantes].sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
  const comMeta = Q.representantes.filter(r => r.meta > 0), atingiram = comMeta.filter(r => faixa(r.pct) === 'boa').length;
  return `<div class="bar">${navMes('mes-nav', S.mes)}<span class="grow"></span><a class="btn" href="/api/pdf/equipe/${S.mes}" target="_blank" rel="noopener">PDF da equipe</a></div>
    <div class="cards">
      <div class="card grande f-${faixa(t.pct)}"><small>Equipe no mês</small><b class="pct">${pctTxt(t.pct)}</b><em>${selo(t.pct)} da meta total</em></div>
      <div class="card"><small>Meta total do mês</small><b>${brl(t.meta)}</b><em>soma das metas de todas as linhas</em></div>
      <div class="card"><small>Realizado</small><b>${brl(t.realizado)}</b><em>${!t.meta ? 'lance as metas para comparar' : t.realizado >= t.meta ? 'superou a meta em ' + brl(t.realizado - t.meta) : 'faltam ' + brl(t.meta - t.realizado) + ' para a meta'}</em></div>
      <div class="card"><small>Atingiram a meta</small><b>${atingiram} de ${comMeta.length}</b><em>${comMeta.length ? 'representantes com meta no mês' : 'nenhuma meta lançada ainda'}</em></div>
    </div>
    ${t.meta || t.realizado ? '' : `<div class="empty">Ainda não há metas nem vendas em ${mesNome(S.mes)}. Vá em <button class="btn sm primary" data-go="lancar">Lançar metas e vendas</button> para começar.</div>`}
    <div class="panel"><h2>Ranking de ${mesNome(S.mes)}</h2>
      <div class="ranking">${ord.map((r, i) => `<div class="rk">
        <span class="pos">${r.meta ? i + 1 + 'º' : '–'}</span>
        <div><b>${esc(r.nome)}</b><div class="muted">${esc(r.tipo || '')}</div></div>
        ${progresso(r.pct)}
        <div style="text-align:right">${pctSpan(r.pct)}<div>${selo(r.pct)}</div></div>
        <div class="valores">${brl(r.realizado)}<br>de ${brl(r.meta)} <button class="btn sm" data-act="ver-rep" data-id="${r.id}">Ver</button></div></div>`).join('')}</div></div>
    <div class="panel"><h2>Meta × realizado por representante</h2>${grafico(Q.representantes.map(r => ({ rotulo: r.nome, meta: r.meta, realizado: r.realizado, pct: r.pct })))}</div>
    ${Q.por_linha.length ? `<div class="panel"><h2>Por linha de produto</h2>${grafico(Q.por_linha.map(l => ({ rotulo: l.linha, meta: l.meta, realizado: l.realizado, pct: l.pct })))}
      <div class="table-wrap"><table><thead><tr><th>Linha</th><th class="num">Meta</th><th class="num">Realizado</th><th class="num">Diferença</th><th class="num">%</th></tr></thead><tbody>
      ${Q.por_linha.map(l => `<tr><td><b>${esc(l.linha)}</b></td><td class="num">${brl(l.meta)}</td><td class="num">${brl(l.realizado)}</td><td class="num">${brl(l.realizado - l.meta)}</td><td class="num">${pctSpan(l.pct)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}`;
};

/* ---------- lançar metas e vendas ---------- */
VIEWS.lancar = async () => {
  const Q = await api('GET', '/api/mes/' + S.mes);
  return `<div class="bar">${navMes('mes-nav', S.mes)}<span class="grow"></span>
      <button class="btn" data-act="copiar-metas">Copiar metas de ${mesNome(proxMes(S.mes, -1))}</button></div>
    <p class="muted" style="margin:0">Digite a <b>meta</b> e o valor <b>realizado</b> (vendido) de cada linha, em reais. O total do mês e o percentual se calculam sozinhos, e cada valor é salvo assim que você sai do campo.</p>
    <div class="lanc">${Q.representantes.map(r => `<div class="rep-card f-${faixa(r.pct)}" style="border-top-color:var(--c)">
      <div class="bar"><div class="grow"><h3>${esc(r.nome)}</h3><span class="muted">${esc(r.tipo || '')}</span></div><div style="text-align:right">${pctSpan(r.pct)}<div>${selo(r.pct)}</div></div></div>
      <div class="table-wrap"><table><thead><tr><th>Linha</th><th class="num">Meta (R$)</th><th class="num">Realizado (R$)</th><th class="num">%</th></tr></thead><tbody>
      ${r.itens.map(i => `<tr><td>${esc(i.linha)}</td>
        <td class="num"><input class="money" type="number" min="0" step="0.01" inputmode="decimal" id="m-${r.id}-${i.linha_id}" data-act="valor" data-rep="${r.id}" data-linha="${i.linha_id}" data-k="meta" value="${i.meta ?? ''}" aria-label="Meta de ${esc(i.linha)}"></td>
        <td class="num"><input class="money" type="number" min="0" step="0.01" inputmode="decimal" id="r-${r.id}-${i.linha_id}" data-act="valor" data-rep="${r.id}" data-linha="${i.linha_id}" data-k="realizado" value="${i.realizado ?? ''}" aria-label="Realizado de ${esc(i.linha)}"></td>
        <td class="num">${pctSpan(i.pct)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Nenhuma linha de produto marcada para este representante (veja em Configurações).</td></tr>'}
      </tbody><tfoot><tr><td>Total do mês</td><td class="num">${brl(r.meta)}</td><td class="num">${brl(r.realizado)}</td><td class="num">${pctSpan(r.pct)}</td></tr></tfoot></table></div>
    </div>`).join('')}</div>`;
};

/* ---------- desempenho individual (mensal e anual) ---------- */
VIEWS.desempenho = async () => {
  const eq = await api('GET', '/api/equipe');
  if (!S.rep || !eq.representantes.some(r => r.id === S.rep)) S.rep = eq.representantes[0]?.id;
  const chips = `<div class="chips" role="group" aria-label="Representante">${eq.representantes.map(r => `<button class="chip" data-act="rep" data-id="${r.id}" aria-pressed="${r.id === S.rep}">${esc(r.nome)}</button>`).join('')}</div>`;
  const seg = `<div class="seg" role="group" aria-label="Período">${[['mensal', 'Mensal'], ['anual', 'Anual']].map(([k, l]) => `<button data-act="modo" data-m="${k}" aria-pressed="${S.modo === k}">${l}</button>`).join('')}</div>`;
  if (!S.rep) return '<div class="empty">Nenhum representante cadastrado. Cadastre em Configurações.</div>';
  if (S.modo === 'mensal') {
    const Q = await api('GET', '/api/mes/' + S.mes), r = Q.representantes.find(x => x.id === S.rep);
    const melhor = [...r.itens].filter(i => i.meta).sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
    return `${chips}<div class="bar">${seg}${navMes('mes-nav', S.mes)}<span class="grow"></span><a class="btn" href="/api/pdf/rep/${r.id}?mes=${S.mes}" target="_blank" rel="noopener">PDF de ${esc(r.nome)}</a></div>
      <div class="cards">
        <div class="card grande f-${faixa(r.pct)}"><small>${esc(r.nome)} em ${mesNome(S.mes)}</small><b class="pct">${pctTxt(r.pct)}</b><em>${selo(r.pct)} da meta do mês</em></div>
        <div class="card"><small>Meta do mês</small><b>${brl(r.meta)}</b><em>${r.itens.filter(i => i.meta).length} linha(s) com meta</em></div>
        <div class="card"><small>Realizado</small><b>${brl(r.realizado)}</b><em>${r.realizado >= r.meta ? 'superou em ' : 'faltaram '}${brl(Math.abs(r.meta - r.realizado))}</em></div>
        <div class="card"><small>Destaques</small><b style="font-size:16px">${melhor.length ? '▲ ' + esc(melhor[0].linha) + ' (' + pctTxt(melhor[0].pct) + ')' : '—'}</b><em>${melhor.length > 1 ? '▼ ' + esc(melhor.at(-1).linha) + ' (' + pctTxt(melhor.at(-1).pct) + ')' : 'lance as metas para comparar'}</em></div>
      </div>
      <div class="panel"><h2>Por linha de produto</h2>${grafico(r.itens.map(i => ({ rotulo: i.linha, meta: i.meta || 0, realizado: i.realizado || 0, pct: i.pct })))}
        <div class="table-wrap"><table><thead><tr><th>Linha</th><th class="num">Meta</th><th class="num">Realizado</th><th class="num">Diferença</th><th class="num">%</th><th></th></tr></thead><tbody>
        ${r.itens.map(i => `<tr><td><b>${esc(i.linha)}</b></td><td class="num">${i.meta == null ? '—' : brl(i.meta)}</td><td class="num">${i.realizado == null ? '—' : brl(i.realizado)}</td><td class="num">${brl((i.realizado || 0) - (i.meta || 0))}</td><td class="num">${pctSpan(i.pct)}</td><td>${i.meta ? selo(i.pct) : ''}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td>Total</td><td class="num">${brl(r.meta)}</td><td class="num">${brl(r.realizado)}</td><td class="num">${brl(r.realizado - r.meta)}</td><td class="num">${pctSpan(r.pct)}</td><td></td></tr></tfoot></table></div></div>
      <div class="panel"><h2>Feedback de ${mesNome(S.mes)}</h2>
        <div class="field"><label for="fb">Anotações para a conversa com ${esc(r.nome)} (saem no PDF dele)</label><textarea id="fb" data-rep="${r.id}" placeholder="ex.: Ótimo resultado em Sementes; atenção a Fertilizantes, combinar visita aos clientes da região X">${esc(r.feedback)}</textarea></div>
        <div><button class="btn primary" data-act="salvar-fb">Salvar feedback</button></div></div>`;
  }
  const A = await api('GET', `/api/anual/${S.ano}?rep=${S.rep}`), t = A.total;
  return `${chips}<div class="bar">${seg}${navAno('ano-nav', S.ano)}<span class="grow"></span></div>
    <div class="cards">
      <div class="card grande f-${faixa(t.pct)}"><small>${esc(A.rep.nome)} em ${S.ano}</small><b class="pct">${pctTxt(t.pct)}</b><em>${selo(t.pct)} da meta do ano</em></div>
      <div class="card"><small>Meta do ano</small><b>${brl(t.meta)}</b><em>soma dos meses lançados</em></div>
      <div class="card"><small>Realizado no ano</small><b>${brl(t.realizado)}</b><em>${t.realizado >= t.meta ? 'superou em ' : 'faltam '}${brl(Math.abs(t.meta - t.realizado))}</em></div>
      <div class="card"><small>Meses com meta atingida</small><b>${t.meses_atingidos} de ${t.meses_com_meta}</b><em>meses com meta lançada</em></div>
    </div>
    <div class="panel"><h2>Mês a mês em ${S.ano}</h2>${grafico(A.por_mes.map(m => ({ rotulo: MESES[Number(m.mes.slice(5)) - 1].slice(0, 3), meta: m.meta, realizado: m.realizado, pct: m.pct })))}
      <div class="table-wrap"><table><thead><tr><th>Mês</th><th class="num">Meta</th><th class="num">Realizado</th><th class="num">Diferença</th><th class="num">%</th><th></th></tr></thead><tbody>
      ${A.por_mes.filter(m => m.meta || m.realizado).map(m => `<tr><td><button class="btn sm" data-act="ir-mes" data-mes="${m.mes}">${mesNome(m.mes)}</button></td><td class="num">${brl(m.meta)}</td><td class="num">${brl(m.realizado)}</td><td class="num">${brl(m.realizado - m.meta)}</td><td class="num">${pctSpan(m.pct)}</td><td>${selo(m.pct)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhum mês lançado neste ano.</td></tr>'}</tbody>
      <tfoot><tr><td>Total do ano</td><td class="num">${brl(t.meta)}</td><td class="num">${brl(t.realizado)}</td><td class="num">${brl(t.realizado - t.meta)}</td><td class="num">${pctSpan(t.pct)}</td><td></td></tr></tfoot></table></div></div>
    ${Object.keys(A.por_linha).length ? `<div class="panel"><h2>Por linha de produto em ${S.ano}</h2>${grafico(Object.entries(A.por_linha).map(([k, v]) => ({ rotulo: k, ...v })))}</div>` : ''}`;
};

/* ---------- relatórios ---------- */
VIEWS.relatorios = async () => {
  const eq = await api('GET', '/api/equipe'), A = await api('GET', '/api/anual/' + S.relAno);
  return `<h1>Relatórios</h1>
    <div class="duas">
      <div class="panel"><h2>Mensal</h2><div class="bar">${navMes('rel-mes', S.relMes)}</div>
        <a class="btn primary" href="/api/pdf/equipe/${S.relMes}" target="_blank" rel="noopener">PDF da equipe em ${mesNome(S.relMes)}</a>
        <span class="lbl">PDF individual (mês e ano do representante)</span>
        <div class="chips">${eq.representantes.map(r => `<a class="btn sm" href="/api/pdf/rep/${r.id}?mes=${S.relMes}" target="_blank" rel="noopener">${esc(r.nome)}</a>`).join('')}</div></div>
      <div class="panel"><h2>Anual</h2><div class="bar">${navAno('rel-ano', S.relAno)}</div>
        <div class="bar"><a class="btn primary" href="/api/pdf/anual/${S.relAno}" target="_blank" rel="noopener">PDF do ano da equipe</a><a class="btn" href="/api/csv/${S.relAno}" download>Exportar ${S.relAno} para Excel</a></div>
        <span class="muted">Equipe em ${S.relAno}: ${pctSpan(A.total.pct)} da meta (${brl(A.total.realizado)} de ${brl(A.total.meta)}).</span></div>
    </div>
    <div class="panel"><h2>Equipe em ${S.relAno}, por representante</h2>${grafico(Object.entries(A.por_rep).map(([k, v]) => ({ rotulo: k, ...v })))}</div>`;
};

/* ---------- configurações ---------- */
VIEWS.config = async () => {
  const c = S.cfg = await api('GET', '/api/config'), adm = S.me.admin, eq = await api('GET', '/api/equipe?todos=1');
  const [users, bks] = adm ? await Promise.all([api('GET', '/api/usuarios'), api('GET', '/api/backups')]) : [[], []];
  const f = (k, l, extra = '') => `<div class="field"><label for="cfg-${k}">${l}</label><input id="cfg-${k}" data-cfg="${k}" value="${esc(c[k])}" ${extra}${adm ? '' : ' disabled'}></div>`;
  return `<h1>Configurações</h1>
  <div class="duas">
    <form class="panel" id="f-cfg"><h2>Empresa (aparece nos PDFs)</h2>
      ${f('nome', 'Nome')}${f('razao', 'Razão social')}<div class="grid2">${f('cnpj', 'CNPJ')}${f('telefone', 'Telefone')}</div>${f('endereco', 'Endereço')}${f('cidade', 'Cidade')}
      <h3>Cores do percentual</h3><div class="grid2">${f('faixa_boa', 'Verde (atingiu) a partir de (%)', 'type="number" min="1"')}${f('faixa_media', 'Amarelo (perto) a partir de (%)', 'type="number" min="0"')}</div>
      <span class="muted">Abaixo do amarelo, fica vermelho.</span>
      ${adm ? '<div><button class="btn primary" type="submit">Salvar</button></div>' : ''}</form>
    <div class="panel"><h2>Logo</h2>
      <div>${c.logo ? `<img src="/logo?v=${Date.now()}" alt="Logo" style="max-height:80px;max-width:220px;background:#fff;padding:4px;border:1px solid var(--line);border-radius:6px">` : '<span class="muted">Nenhuma logo enviada ainda.</span>'}</div>
      ${adm ? '<div class="field"><label for="cfg-logo">Enviar logo (PNG ou JPG)</label><input type="file" id="cfg-logo" accept="image/png,image/jpeg"></div>' : ''}
      <h2>Minha conta</h2><div class="bar"><span class="grow">Você está como <b>${esc(S.me.nome)}</b></span><button class="btn sm" data-act="trocar-senha">Trocar minha senha</button></div></div>
  </div>
  <div class="panel"><h2>Representantes e linhas que vendem</h2>
    <div class="table-wrap"><table><thead><tr><th>Nome</th><th>Tipo</th><th>Linhas de produto</th><th>Ativo</th><th></th></tr></thead><tbody>
    ${eq.representantes.map(r => `<tr><td><input id="rn-${r.id}" value="${esc(r.nome)}" style="min-width:130px"></td>
      <td><select id="rt-${r.id}" style="width:auto">${['Vendedor', 'Representante comercial'].map(t => `<option${t === r.tipo ? ' selected' : ''}>${t}</option>`).join('')}</select></td>
      <td><div class="checks">${eq.linhas.map(l => `<label><input type="checkbox" class="rl-${r.id}" value="${l.id}"${r.linhas.includes(l.id) ? ' checked' : ''}>${esc(l.nome)}</label>`).join('')}</div></td>
      <td><input type="checkbox" id="ra-${r.id}" style="width:auto"${r.ativo ? ' checked' : ''} aria-label="Ativo"></td>
      <td><button class="btn sm primary" data-act="salvar-rep" data-id="${r.id}">Salvar</button></td></tr>`).join('')}</tbody></table></div>
    <div class="box"><span class="lbl">Novo representante</span><div class="bar"><input id="nr-nome" placeholder="Nome" style="max-width:220px"><select id="nr-tipo" style="width:auto"><option>Vendedor</option><option>Representante comercial</option></select><button class="btn primary" data-act="novo-rep">Adicionar</button></div>
      <span class="muted">Depois de adicionar, marque as linhas que ele vende e clique em Salvar. Quem sair da equipe: desmarque “Ativo” (o histórico continua guardado).</span></div></div>
  <div class="panel"><h2>Linhas de produto</h2>
    <div class="checks">${eq.linhas.map(l => `<span class="bar" style="gap:4px"><input id="ln-${l.id}" value="${esc(l.nome)}" style="width:170px"><label class="muted" style="display:inline-flex;gap:4px;align-items:center"><input type="checkbox" id="la-${l.id}" style="width:auto"${l.ativo ? ' checked' : ''}>ativa</label><button class="btn sm" data-act="salvar-linha" data-id="${l.id}">Salvar</button></span>`).join('')}</div>
    <div class="bar"><input id="nl-nome" placeholder="Nova linha (ex.: Sementes de pastagem)" style="max-width:300px"><button class="btn primary" data-act="nova-linha">Adicionar linha</button></div></div>
  ${adm ? `<div class="duas">
    <div class="panel"><h2>Usuários do sistema</h2>
      <div class="table-wrap"><table><tbody>${users.map(u => `<tr><td><b>${esc(u.nome)}</b><div class="muted">usuário: ${esc(u.login)}${u.admin ? ' · administrador' : ''}${u.ativo ? '' : ' · desativado'}</div></td>
        <td><input type="password" id="nova-${u.id}" placeholder="nova senha" autocomplete="new-password" style="max-width:150px"></td><td><button class="btn sm" data-act="redefinir" data-id="${u.id}">Redefinir senha</button></td></tr>`).join('')}</tbody></table></div>
      <div class="box"><span class="lbl">Novo usuário</span><div class="grid3"><input id="nu-nome" placeholder="Nome"><input id="nu-login" placeholder="usuário (sem espaço)"><input id="nu-senha" type="password" placeholder="senha inicial" autocomplete="new-password"></div>
        <div class="bar"><label class="muted" style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" id="nu-admin" style="width:auto">Administrador</label><button class="btn primary" data-act="criar-usuario">Criar</button></div></div></div>
    <div class="panel"><h2>Backup</h2><p class="muted" style="margin:0">Cópia automática todo dia. Uma vez por mês, baixe a mais recente e guarde no Google Drive ou num pendrive.</p>
      <div><button class="btn" data-act="backup">Fazer backup agora</button></div>
      <div class="table-wrap" style="max-height:220px;overflow-y:auto"><table><tbody>${bks.map(b => `<tr><td>${esc(b.arquivo)}</td><td class="num">${(b.tamanho / 1024).toFixed(0)} KB</td><td><a class="btn sm" href="/api/backups/${encodeURIComponent(b.arquivo)}" download>Baixar</a></td></tr>`).join('')}</tbody></table></div></div>
  </div>` : ''}`;
};
AFTER.config = () => {
  $('#f-cfg')?.addEventListener('submit', tenta(async e => {
    e.preventDefault(); const b = {}; document.querySelectorAll('[data-cfg]').forEach(i => b[i.dataset.cfg] = i.value);
    S.cfg = await api('PUT', '/api/config', b); toast('Configurações salvas'); render();
  }));
  $('#cfg-logo')?.addEventListener('change', tenta(async e => {
    const f = e.target.files[0]; if (!f) return;
    await api('POST', '/api/logo', undefined, f); S.cfg = await api('GET', '/api/config'); marca(S.cfg); toast('Logo atualizada'); render();
  }));
};

/* ---------- eventos ---------- */
document.addEventListener('click', tenta(async e => {
  const cl = e.target.closest('[data-close]'); if (cl) { $('#' + cl.dataset.close).hidden = true; return; }
  const go = e.target.closest('[data-go]'); if (go) { S.view = go.dataset.go; return render(); }
  const t = e.target.closest('[data-view],[data-act]'); if (!t) return;
  if (t.dataset.view) { S.view = t.dataset.view; return render(); }
  const a = t.dataset.act, id = Number(t.dataset.id);
  switch (a) {
    case 'logout': await api('POST', '/api/logout'); S.me = null; return mostrarLogin();
    case 'trocar-senha': return abrirSenha(false);
    case 'mes-nav': S.mes = proxMes(S.mes, +t.dataset.d); return render();
    case 'ano-nav': S.ano += +t.dataset.d; return render();
    case 'rel-mes': S.relMes = proxMes(S.relMes, +t.dataset.d); return render();
    case 'rel-ano': S.relAno += +t.dataset.d; return render();
    case 'ver-rep': S.rep = id; S.modo = 'mensal'; S.view = 'desempenho'; return render();
    case 'rep': S.rep = id; return render();
    case 'modo': S.modo = t.dataset.m; if (S.modo === 'anual') S.ano = Number(S.mes.slice(0, 4)); return render();
    case 'ir-mes': S.mes = t.dataset.mes; S.modo = 'mensal'; return render();
    case 'copiar-metas': { const r = await api('POST', `/api/mes/${S.mes}/copiar-metas`); toast(r.copiadas ? `${r.copiadas} meta(s) copiada(s). As que já estavam preenchidas não mudaram.` : 'As metas deste mês já estavam preenchidas.'); return render(); }
    case 'salvar-fb': await api('PUT', '/api/feedback', { rep_id: Number($('#fb').dataset.rep), mes: S.mes, texto: $('#fb').value }); return toast('Feedback salvo');
    case 'salvar-rep': await api('PUT', '/api/representantes/' + id, { nome: $('#rn-' + id).value, tipo: $('#rt-' + id).value, ativo: $('#ra-' + id).checked, linhas: [...document.querySelectorAll('.rl-' + id + ':checked')].map(x => Number(x.value)) }); toast('Representante salvo'); return render();
    case 'novo-rep': await api('POST', '/api/representantes', { nome: $('#nr-nome').value, tipo: $('#nr-tipo').value, linhas: [] }); toast('Representante adicionado: marque as linhas dele e clique em Salvar'); return render();
    case 'salvar-linha': await api('PUT', '/api/linhas/' + id, { nome: $('#ln-' + id).value, ativo: $('#la-' + id).checked }); toast('Linha salva'); return render();
    case 'nova-linha': await api('POST', '/api/linhas', { nome: $('#nl-nome').value }); toast('Linha adicionada: marque nos representantes que a vendem'); return render();
    case 'redefinir': await api('POST', `/api/usuarios/${id}/redefinir`, { nova: $('#nova-' + id).value }); $('#nova-' + id).value = ''; return toast('Senha redefinida. No próximo acesso a pessoa cria uma senha pessoal.');
    case 'criar-usuario': await api('POST', '/api/usuarios', { nome: $('#nu-nome').value, login: $('#nu-login').value, senha: $('#nu-senha').value, admin: $('#nu-admin').checked }); toast('Usuário criado'); return render();
    case 'backup': { const b = await api('POST', '/api/backups'); toast('Backup criado: ' + b.arquivo); return render(); }
  }
}));
// cada valor de meta/realizado é salvo ao sair do campo; a tela é redesenhada com os novos totais
document.addEventListener('change', tenta(async e => {
  const t = e.target; if (t.dataset.act !== 'valor') return;
  const rep = t.dataset.rep, linha = t.dataset.linha;
  const meta = $(`#m-${rep}-${linha}`).value, realizado = $(`#r-${rep}-${linha}`).value;
  if ((meta && Number(meta) < 0) || (realizado && Number(realizado) < 0)) throw new Error('Os valores não podem ser negativos.');
  await api('PUT', '/api/mes', { mes: S.mes, valores: [{ rep_id: rep, linha_id: linha, meta, realizado }] });
  const prox = document.activeElement?.id; await render(); if (prox) document.getElementById(prox)?.focus();
  toast('Salvo');
}));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#ov-senha').hidden && !$('#senha-fechar').hidden) $('#ov-senha').hidden = true; });

(async () => {
  try { S.me = await fetch('/api/me').then(r => r.ok ? r.json() : null); if (!S.me) throw 0; await iniciar(); } catch { mostrarLogin(); }
})();
