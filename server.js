// Agromaio Agronegócios — metas e desempenho dos representantes comerciais
// Servidor: guarda os dados em SQLite (pasta "dados" ou o volume do Railway) e serve as telas.
process.removeAllListeners('warning');
process.on('warning', w => { if (w.name !== 'ExperimentalWarning') console.warn(w); });

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const PDFDocument = require('pdfkit');

const PORT = Number(process.env.PORT) || 3000;
// APP_NUVEM=1 quando roda num servidor na internet (Railway)
const NUVEM = process.env.APP_NUVEM === '1';
const BASE = __dirname;
const DADOS = process.env.APP_DADOS || path.join(BASE, 'dados');
const BACKUPS = path.join(DADOS, 'backups');
fs.mkdirSync(BACKUPS, { recursive: true });

const db = new DatabaseSync(path.join(DADOS, 'agromaio.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS usuarios(
  id INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, nome TEXT NOT NULL, senha_hash TEXT NOT NULL,
  admin INTEGER DEFAULT 0, ativo INTEGER DEFAULT 1, trocar_senha INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessoes(token TEXT PRIMARY KEY, usuario_id INTEGER NOT NULL, expira TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS representantes(
  id INTEGER PRIMARY KEY, nome TEXT NOT NULL, tipo TEXT, ordem INTEGER DEFAULT 0, ativo INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS linhas(id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE, ordem INTEGER DEFAULT 0, ativo INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS rep_linhas(rep_id INTEGER NOT NULL REFERENCES representantes(id), linha_id INTEGER NOT NULL REFERENCES linhas(id), PRIMARY KEY(rep_id, linha_id));
-- meta e venda realizada de cada representante, em cada linha, em cada mês (AAAA-MM)
CREATE TABLE IF NOT EXISTS metas(
  rep_id INTEGER NOT NULL REFERENCES representantes(id), linha_id INTEGER NOT NULL REFERENCES linhas(id), mes TEXT NOT NULL,
  meta REAL, realizado REAL, atualizado_em TEXT, atualizado_por TEXT, PRIMARY KEY(rep_id, linha_id, mes));
CREATE TABLE IF NOT EXISTS feedbacks(rep_id INTEGER NOT NULL REFERENCES representantes(id), mes TEXT NOT NULL, texto TEXT, atualizado_em TEXT, atualizado_por TEXT, PRIMARY KEY(rep_id, mes));
CREATE TABLE IF NOT EXISTS historico(id INTEGER PRIMARY KEY, quando TEXT, usuario TEXT, acao TEXT);
CREATE TABLE IF NOT EXISTS config(chave TEXT PRIMARY KEY, valor TEXT);
CREATE INDEX IF NOT EXISTS ix_metas_mes ON metas(mes);
`);

/* ---------------- configurações ---------------- */
const CONFIG_PADRAO = {
  nome: 'Agromaio Agronegócios', razao: 'AGROMAIO COMERCIO DE INSUMOS LTDA', cnpj: '21.132.843/0001-11',
  endereco: 'Rua Três de Maio, 570 - Vila Manchinha, Interior', cidade: 'Três de Maio/RS', telefone: '',
  faixa_boa: '100', faixa_media: '80', logo: ''
};
function getConfig() {
  const c = { ...CONFIG_PADRAO };
  for (const r of db.prepare('SELECT chave, valor FROM config').all()) c[r.chave] = r.valor;
  return c;
}
const setConfig = db.prepare('INSERT INTO config(chave, valor) VALUES(?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor');
// logo da Agromaio que acompanha o sistema, usada até alguém enviar outra em Configurações
if (!getConfig().logo && fs.existsSync(path.join(BASE, 'logo-padrao.png'))) {
  fs.copyFileSync(path.join(BASE, 'logo-padrao.png'), path.join(DADOS, 'logo.png'));
  setConfig.run('logo', 'logo.png');
}

/* ---------------- usuários ---------------- */
function hashSenha(senha) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(senha, salt, 64).toString('hex');
}
function confereSenha(senha, h) {
  const [salt, hash] = String(h).split(':');
  if (!salt || !hash) return false;
  const a = crypto.scryptSync(senha, salt, 64), b = Buffer.from(hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// primeiro acesso: Roger Weimer, com a senha pedida pela empresa (pode ser trocada em Configurações)
if (!db.prepare('SELECT COUNT(*) n FROM usuarios').get().n) {
  db.prepare('INSERT INTO usuarios(login, nome, senha_hash, admin) VALUES(?,?,?,1)').run('roger', 'Roger Weimer', hashSenha(process.env.APP_SENHA_INICIAL || 'roger2026'));
}

/* ---------------- equipe e linhas iniciais ---------------- */
if (!db.prepare('SELECT COUNT(*) n FROM linhas').get().n) {
  const LINHAS = ['Químicos', 'Sementes', 'Fertilizantes', 'Especialidades', 'Rações', 'Farelos', 'Concentrados', 'Loja interna'];
  const insL = db.prepare('INSERT INTO linhas(nome, ordem) VALUES(?, ?)');
  LINHAS.forEach((n, i) => insL.run(n, i));
  const id = n => db.prepare('SELECT id FROM linhas WHERE nome = ?').get(n).id;
  const EQUIPE = [
    ['Cleiton', 'Vendedor', ['Químicos', 'Sementes', 'Fertilizantes', 'Especialidades']],
    ['Luiz', 'Vendedor', ['Químicos', 'Sementes', 'Fertilizantes', 'Especialidades', 'Rações', 'Farelos', 'Concentrados', 'Loja interna']],
    ['Jair', 'Vendedor', ['Químicos', 'Sementes', 'Fertilizantes', 'Especialidades', 'Rações', 'Farelos', 'Concentrados', 'Loja interna']],
    ['Jonas', 'Representante comercial', ['Químicos', 'Sementes', 'Rações', 'Farelos', 'Especialidades']],
    ['Geovani', 'Representante comercial', ['Químicos', 'Sementes', 'Rações', 'Farelos', 'Especialidades']],
    ['Eliseu', 'Representante comercial', ['Químicos', 'Sementes', 'Rações', 'Farelos', 'Especialidades']]
  ];
  EQUIPE.forEach(([nome, tipo, ls], i) => {
    const rid = Number(db.prepare('INSERT INTO representantes(nome, tipo, ordem) VALUES(?,?,?)').run(nome, tipo, i).lastInsertRowid);
    ls.forEach(l => db.prepare('INSERT INTO rep_linhas(rep_id, linha_id) VALUES(?,?)').run(rid, id(l)));
  });
}

/* ---------------- utilidades ---------------- */
const agora = () => new Date().toISOString();
const pad = n => String(n).padStart(2, '0');
const hoje = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const valorOuNull = v => (v === '' || v == null || !Number.isFinite(Number(v))) ? null : Math.max(0, +Number(v).toFixed(2));
const txt = v => v == null ? '' : String(v).trim();
const mesOk = s => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(s || ''));
const anoOk = s => /^\d{4}$/.test(String(s || ''));
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const MES_CURTO = MESES.map(m => m.slice(0, 3));
const mesNome = m => `${MESES[Number(m.slice(5, 7)) - 1]}/${m.slice(0, 4)}`;
function mesAnterior(m) { const [y, mm] = m.split('-').map(Number); const d = new Date(y, mm - 2, 1); return d.getFullYear() + '-' + pad(d.getMonth() + 1); }
const brl = n => (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const pct = (r, m) => m > 0 ? r / m * 100 : null;
const pctTxt = p => p == null ? '—' : p.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
function log(usuario, acao) { db.prepare('INSERT INTO historico(quando, usuario, acao) VALUES(?,?,?)').run(agora(), usuario, acao); }
class Erro extends Error { constructor(status, msg) { super(msg); this.status = status; } }
function transacao(fn) { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } }
function faixa(p) {
  const c = getConfig();
  if (p == null) return 'sem';
  return p >= num(c.faixa_boa) ? 'boa' : p >= num(c.faixa_media) ? 'media' : 'baixa';
}

/* ---------------- equipe ---------------- */
function equipe(todos) {
  const reps = db.prepare(`SELECT * FROM representantes ${todos ? '' : 'WHERE ativo = 1'} ORDER BY ordem, nome`).all();
  const rl = db.prepare('SELECT linha_id FROM rep_linhas WHERE rep_id = ?');
  reps.forEach(r => { r.linhas = rl.all(r.id).map(x => x.linha_id); });
  return { representantes: reps, linhas: db.prepare(`SELECT * FROM linhas ${todos ? '' : 'WHERE ativo = 1'} ORDER BY ordem, nome`).all() };
}
function salvarRep(id, b, u) {
  const nome = txt(b.nome);
  if (!nome) throw new Erro(400, 'Informe o nome.');
  const linhas = (Array.isArray(b.linhas) ? b.linhas : []).map(Number).filter(Boolean);
  return transacao(() => {
    if (id) {
      if (!db.prepare('SELECT id FROM representantes WHERE id = ?').get(id)) throw new Erro(404, 'Representante não encontrado.');
      db.prepare('UPDATE representantes SET nome = ?, tipo = ?, ativo = ? WHERE id = ?').run(nome, txt(b.tipo), b.ativo === false ? 0 : 1, id);
    } else {
      id = Number(db.prepare('INSERT INTO representantes(nome, tipo, ordem) VALUES(?,?, (SELECT COALESCE(MAX(ordem), 0) + 1 FROM representantes))').run(nome, txt(b.tipo)).lastInsertRowid);
    }
    db.prepare('DELETE FROM rep_linhas WHERE rep_id = ?').run(id);
    for (const l of linhas) if (db.prepare('SELECT id FROM linhas WHERE id = ?').get(l)) db.prepare('INSERT INTO rep_linhas(rep_id, linha_id) VALUES(?,?)').run(id, l);
    log(u.nome, `salvou o representante ${nome}`);
    return { id };
  });
}

/* ---------------- metas e desempenho ---------------- */
// quadro de um mês: cada representante, com as linhas que vende, meta, realizado e percentual
function quadroMes(mes) {
  const { representantes, linhas } = equipe();
  const nomeLinha = Object.fromEntries(linhas.map(l => [l.id, l.nome]));
  const valores = db.prepare('SELECT * FROM metas WHERE mes = ?').all(mes);
  const v = (r, l) => valores.find(x => x.rep_id === r && x.linha_id === l);
  const fb = Object.fromEntries(db.prepare('SELECT rep_id, texto FROM feedbacks WHERE mes = ?').all(mes).map(f => [f.rep_id, f.texto]));
  const reps = representantes.map(r => {
    // linhas do representante, e também qualquer linha que já tenha valor lançado no mês
    const ids = [...new Set([...r.linhas, ...valores.filter(x => x.rep_id === r.id && (x.meta || x.realizado)).map(x => x.linha_id)])].filter(id => nomeLinha[id]);
    const itens = ids.map(id => { const x = v(r.id, id) || {}; return { linha_id: id, linha: nomeLinha[id], meta: x.meta ?? null, realizado: x.realizado ?? null, pct: pct(num(x.realizado), num(x.meta)) }; });
    const meta = itens.reduce((s, i) => s + num(i.meta), 0), realizado = itens.reduce((s, i) => s + num(i.realizado), 0), p = pct(realizado, meta);
    return { id: r.id, nome: r.nome, tipo: r.tipo, itens, meta, realizado, pct: p, faixa: faixa(p), feedback: fb[r.id] || '' };
  });
  const meta = reps.reduce((s, r) => s + r.meta, 0), realizado = reps.reduce((s, r) => s + r.realizado, 0);
  const porLinha = linhas.map(l => {
    const m = valores.filter(x => x.linha_id === l.id).reduce((s, x) => s + num(x.meta), 0), re = valores.filter(x => x.linha_id === l.id).reduce((s, x) => s + num(x.realizado), 0);
    return { linha: l.nome, meta: m, realizado: re, pct: pct(re, m) };
  }).filter(x => x.meta || x.realizado);
  return { mes, representantes: reps, total: { meta, realizado, pct: pct(realizado, meta), faixa: faixa(pct(realizado, meta)) }, por_linha: porLinha, faixas: { boa: num(getConfig().faixa_boa), media: num(getConfig().faixa_media) } };
}
function salvarValores(b, u) {
  if (!mesOk(b.mes)) throw new Erro(400, 'Mês inválido.');
  const lista = Array.isArray(b.valores) ? b.valores : [];
  transacao(() => {
    for (const x of lista) {
      const rep = Number(x.rep_id), linha = Number(x.linha_id);
      if (!db.prepare('SELECT id FROM representantes WHERE id = ?').get(rep) || !db.prepare('SELECT id FROM linhas WHERE id = ?').get(linha)) continue;
      db.prepare(`INSERT INTO metas(rep_id, linha_id, mes, meta, realizado, atualizado_em, atualizado_por) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(rep_id, linha_id, mes) DO UPDATE SET meta = excluded.meta, realizado = excluded.realizado, atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por`)
        .run(rep, linha, b.mes, valorOuNull(x.meta), valorOuNull(x.realizado), agora(), u.nome);
    }
  });
  log(u.nome, `lançou metas/vendas de ${mesNome(b.mes)}`);
  return quadroMes(b.mes);
}
// copia as metas do mês anterior para os campos de meta ainda vazios (as vendas não são copiadas)
function copiarMetas(mes, u) {
  if (!mesOk(mes)) throw new Erro(400, 'Mês inválido.');
  const ant = mesAnterior(mes), origem = db.prepare('SELECT * FROM metas WHERE mes = ? AND meta IS NOT NULL').all(ant);
  if (!origem.length) throw new Erro(400, `Não há metas lançadas em ${mesNome(ant)} para copiar.`);
  let n = 0;
  transacao(() => {
    for (const o of origem) {
      const atual = db.prepare('SELECT meta FROM metas WHERE rep_id = ? AND linha_id = ? AND mes = ?').get(o.rep_id, o.linha_id, mes);
      if (atual && atual.meta != null) continue;
      db.prepare(`INSERT INTO metas(rep_id, linha_id, mes, meta, atualizado_em, atualizado_por) VALUES(?,?,?,?,?,?)
        ON CONFLICT(rep_id, linha_id, mes) DO UPDATE SET meta = excluded.meta, atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por`).run(o.rep_id, o.linha_id, mes, o.meta, agora(), u.nome);
      n++;
    }
  });
  log(u.nome, `copiou ${n} metas de ${mesNome(ant)} para ${mesNome(mes)}`);
  return { copiadas: n };
}
// desempenho no ano: mês a mês e por linha, de um representante (rep) ou da equipe toda
function anual(ano, rep) {
  const meses = Array.from({ length: 12 }, (_, i) => `${ano}-${pad(i + 1)}`);
  const w = rep ? ' AND m.rep_id = ?' : '', p = rep ? [rep] : [];
  const linhas = db.prepare(`SELECT m.mes, m.linha_id, l.nome AS linha, m.rep_id, r.nome AS rep, m.meta, m.realizado FROM metas m JOIN linhas l ON l.id = m.linha_id JOIN representantes r ON r.id = m.rep_id
    WHERE substr(m.mes, 1, 4) = ?${w}`).all(String(ano), ...p);
  const porMes = meses.map(m => { const l = linhas.filter(x => x.mes === m), meta = l.reduce((s, x) => s + num(x.meta), 0), re = l.reduce((s, x) => s + num(x.realizado), 0); return { mes: m, meta, realizado: re, pct: pct(re, meta) }; });
  const porLinha = {}, porRep = {};
  for (const x of linhas) {
    const a = porLinha[x.linha] ||= { meta: 0, realizado: 0 }; a.meta += num(x.meta); a.realizado += num(x.realizado);
    const b = porRep[x.rep] ||= { meta: 0, realizado: 0 }; b.meta += num(x.meta); b.realizado += num(x.realizado);
  }
  const fechar = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { ...v, pct: pct(v.realizado, v.meta) }]));
  const meta = porMes.reduce((s, x) => s + x.meta, 0), realizado = porMes.reduce((s, x) => s + x.realizado, 0);
  const comMeta = porMes.filter(x => x.meta > 0);
  return { ano: Number(ano), rep: rep ? db.prepare('SELECT id, nome, tipo FROM representantes WHERE id = ?').get(rep) : null, por_mes: porMes, por_linha: fechar(porLinha), por_rep: fechar(porRep),
    total: { meta, realizado, pct: pct(realizado, meta), faixa: faixa(pct(realizado, meta)), meses_com_meta: comMeta.length, meses_atingidos: comMeta.filter(x => x.pct >= num(getConfig().faixa_boa)).length } };
}

/* ---------------- PDF ---------------- */
const VERDE = '#035e33', OURO = '#009748', CINZA = '#5b6458', TINTA = '#18211a', LINHA = '#d9ded3';
const COR_FAIXA = { boa: '#1f8a4c', media: '#c48a12', baixa: '#b83a3a', sem: '#8a948a' };
// a fonte padrão do PDF não tem emojis nem símbolos fora do português: são retirados só no PDF
const limpa = v => String(v ?? '').replace(/[^\n\x20-\x7E\xA0-\xFF–—‘’“”•…€]/gu, '').trim();
function logoPath() { const l = getConfig().logo; const p = l && path.join(DADOS, l); return p && fs.existsSync(p) ? p : null; }
function novoPdf(res, nome, titulo, layout = 'portrait') {
  const doc = new PDFDocument({ size: 'A4', layout, margin: 40, bufferPages: true, info: { Title: titulo, Author: getConfig().nome } });
  res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${nome}"` });
  doc.pipe(res);
  return doc;
}
const larg = doc => doc.page.width - 80, limite = doc => doc.page.height - 60;
function cabecalho(doc, titulo, sub) {
  const c = getConfig(), W = larg(doc), lp = logoPath();
  let x = 40;
  if (lp) { try { doc.image(lp, 40, 32, { fit: [120, 60] }); x = 172; } catch { } }
  doc.y = 36;
  if (!lp) doc.font('Helvetica-Bold').fontSize(15).fillColor(VERDE).text(c.nome, x, doc.y);
  doc.font('Helvetica').fontSize(8.5).fillColor(CINZA);
  for (const l of [c.razao, c.cnpj && 'CNPJ ' + c.cnpj, c.endereco, [c.cidade, c.telefone].filter(Boolean).join(' · ')].filter(Boolean)) doc.text(l, x, doc.y + 1, { width: W / 2 + 40 - x });
  const yE = doc.y;
  doc.font('Helvetica-Bold').fontSize(13).fillColor(VERDE).text(titulo, 40 + W / 2, 38, { width: W / 2, align: 'right' });
  if (sub) doc.font('Helvetica').fontSize(9.5).fillColor(CINZA).text(sub, 40 + W / 2, doc.y + 2, { width: W / 2, align: 'right' });
  const y = Math.max(doc.y, yE, 92) + 8;
  doc.moveTo(40, y).lineTo(40 + W, y).lineWidth(1.5).strokeColor(VERDE).stroke();
  doc.y = y + 12; doc.x = 40;
}
function rodape(doc) {
  const r = doc.bufferedPageRange();
  for (let i = r.start; i < r.start + r.count; i++) {
    doc.switchToPage(i); doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(7.5).fillColor(CINZA).text(`${getConfig().nome} · Emitido em ${new Date().toLocaleString('pt-BR')} · Página ${i + 1} de ${r.count}`, 40, doc.page.height - 32, { width: larg(doc), align: 'center', lineBreak: false });
  }
}
function garante(doc, h) { if (doc.y + h > limite(doc)) { doc.addPage(); doc.y = 40; } }
function secao(doc, t) { garante(doc, 60); doc.moveDown(0.5).font('Helvetica-Bold').fontSize(11).fillColor(VERDE).text(t, 40, doc.y); doc.moveDown(0.3); }
function tabela(doc, cols, linhas, opts = {}) {
  const W = larg(doc), tot = cols.reduce((s, c) => s + c.w, 0), ws = cols.map(c => c.w / tot * W), fonte = opts.fonte || 9;
  const cab = () => { garante(doc, 40); const y = doc.y; let x = 40; doc.rect(40, y, W, 18).fill('#eef2ea'); doc.font('Helvetica-Bold').fontSize(8).fillColor(CINZA);
    cols.forEach((c, i) => { doc.text(c.t, x + 4, y + 5, { width: ws[i] - 8, align: c.align || 'left', lineBreak: false }); x += ws[i]; }); doc.y = y + 20; };
  cab();
  for (let l of linhas) {
    const destaque = l.destaque; l = (l.celulas || l).map(limpa);
    doc.font(destaque ? 'Helvetica-Bold' : 'Helvetica').fontSize(fonte);
    const h = Math.max(...l.map((v, i) => doc.heightOfString(v, { width: ws[i] - 8 }))) + 6;
    if (doc.y + h > limite(doc)) { doc.addPage(); doc.y = 40; cab(); doc.font(destaque ? 'Helvetica-Bold' : 'Helvetica').fontSize(fonte); }
    const y = doc.y; let x = 40;
    l.forEach((v, i) => { doc.fillColor(opts.cor?.(i, v) || TINTA).text(v, x + 4, y + 3, { width: ws[i] - 8, align: cols[i].align || 'left' }); x += ws[i]; });
    doc.y = y + h; doc.moveTo(40, doc.y).lineTo(40 + W, doc.y).lineWidth(0.5).strokeColor(LINHA).stroke();
  }
  doc.moveDown(0.3); doc.x = 40;
}
// barras de meta (claras) e realizado (cor da faixa) lado a lado, com o percentual em cima
function grafico(doc, itens, h = 170) {
  garante(doc, h + 40);
  const W = larg(doc), x0 = 40, y0 = doc.y + 10, base = y0 + h, max = Math.max(1, ...itens.flatMap(i => [i.meta, i.realizado]));
  const passo = W / Math.max(1, itens.length), bw = Math.min(26, passo / 3);
  doc.moveTo(x0, base).lineTo(x0 + W, base).lineWidth(0.8).strokeColor('#9aa39a').stroke();
  itens.forEach((it, i) => {
    const cx = x0 + passo * i + passo / 2, hm = it.meta / max * (h - 18), hr = it.realizado / max * (h - 18);
    doc.rect(cx - bw - 1, base - hm, bw, hm).fill('#cfd8c8');
    doc.rect(cx + 1, base - hr, bw, hr).fill(COR_FAIXA[faixa(it.pct)]);
    if (it.meta || it.realizado) doc.font('Helvetica-Bold').fontSize(7.5).fillColor(COR_FAIXA[faixa(it.pct)]).text(pctTxt(it.pct), cx - 30, base - Math.max(hm, hr) - 11, { width: 60, align: 'center', lineBreak: false });
    doc.font('Helvetica').fontSize(7.5).fillColor(CINZA).text(limpa(it.rotulo), cx - passo / 2 + 2, base + 4, { width: passo - 4, align: 'center', lineBreak: false, ellipsis: true });
  });
  const ly = base + 18;
  doc.rect(x0, ly, 9, 9).fill('#cfd8c8'); doc.font('Helvetica').fontSize(8).fillColor(CINZA).text('Meta', x0 + 13, ly + 1, { lineBreak: false });
  doc.rect(x0 + 50, ly, 9, 9).fill(COR_FAIXA.boa); doc.text('Realizado (verde: atingiu · amarelo: perto · vermelho: abaixo)', x0 + 63, ly + 1, { lineBreak: false });
  doc.y = ly + 18; doc.x = 40;
}
const corPct = (col) => (i, v) => i === col ? (v === '—' ? CINZA : COR_FAIXA[faixa(parseFloat(v.replace('.', '').replace(',', '.')))]) : null;
function pdfEquipe(res, mes) {
  const Q = quadroMes(mes), doc = novoPdf(res, `desempenho-equipe-${mes}.pdf`, 'Desempenho da equipe');
  cabecalho(doc, 'DESEMPENHO DA EQUIPE', mesNome(mes));
  secao(doc, `Resultado geral: ${pctTxt(Q.total.pct)} da meta`);
  tabela(doc, [{ t: 'META DO MÊS', w: 1, align: 'right' }, { t: 'REALIZADO', w: 1, align: 'right' }, { t: 'DIFERENÇA', w: 1, align: 'right' }, { t: '% DA META', w: 1, align: 'right' }],
    [[brl(Q.total.meta), brl(Q.total.realizado), brl(Q.total.realizado - Q.total.meta), pctTxt(Q.total.pct)]], { cor: corPct(3), fonte: 10 });
  secao(doc, 'Por representante');
  grafico(doc, Q.representantes.map(r => ({ rotulo: r.nome, meta: r.meta, realizado: r.realizado, pct: r.pct })));
  tabela(doc, [{ t: 'REPRESENTANTE', w: 30 }, { t: 'META', w: 18, align: 'right' }, { t: 'REALIZADO', w: 18, align: 'right' }, { t: 'DIFERENÇA', w: 18, align: 'right' }, { t: '%', w: 12, align: 'right' }],
    [...Q.representantes].sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1)).map(r => [r.nome, brl(r.meta), brl(r.realizado), brl(r.realizado - r.meta), pctTxt(r.pct)]), { cor: corPct(4) });
  if (Q.por_linha.length) {
    secao(doc, 'Por linha de produto');
    tabela(doc, [{ t: 'LINHA', w: 30 }, { t: 'META', w: 18, align: 'right' }, { t: 'REALIZADO', w: 18, align: 'right' }, { t: 'DIFERENÇA', w: 18, align: 'right' }, { t: '%', w: 12, align: 'right' }],
      Q.por_linha.map(l => [l.linha, brl(l.meta), brl(l.realizado), brl(l.realizado - l.meta), pctTxt(l.pct)]), { cor: corPct(4) });
  }
  rodape(doc); doc.end();
}
function pdfRep(res, repId, mes, ano) {
  const Q = quadroMes(mes), r = Q.representantes.find(x => x.id === repId);
  if (!r) throw new Erro(404, 'Representante não encontrado.');
  const A = anual(ano, repId), doc = novoPdf(res, `desempenho-${r.nome.toLowerCase()}-${mes}.pdf`, 'Desempenho de ' + r.nome);
  cabecalho(doc, 'DESEMPENHO INDIVIDUAL', `${r.nome} · ${mesNome(mes)}`);
  secao(doc, `${r.nome}${r.tipo ? ' (' + r.tipo + ')' : ''}: ${pctTxt(r.pct)} da meta em ${mesNome(mes)}`);
  tabela(doc, [{ t: 'LINHA', w: 30 }, { t: 'META', w: 18, align: 'right' }, { t: 'REALIZADO', w: 18, align: 'right' }, { t: 'DIFERENÇA', w: 18, align: 'right' }, { t: '%', w: 12, align: 'right' }],
    [...r.itens.map(i => [i.linha, i.meta == null ? '—' : brl(i.meta), i.realizado == null ? '—' : brl(i.realizado), brl(num(i.realizado) - num(i.meta)), pctTxt(i.pct)]),
      { celulas: ['TOTAL DO MÊS', brl(r.meta), brl(r.realizado), brl(r.realizado - r.meta), pctTxt(r.pct)], destaque: true }], { cor: corPct(4) });
  grafico(doc, r.itens.map(i => ({ rotulo: i.linha, meta: num(i.meta), realizado: num(i.realizado), pct: i.pct })), 140);
  if (r.feedback) { secao(doc, 'Feedback do mês'); doc.font('Helvetica').fontSize(10).fillColor(TINTA).text(limpa(r.feedback), 40, doc.y, { width: larg(doc) }); }
  doc.addPage(); doc.y = 40;
  secao(doc, `Ano de ${ano}: ${pctTxt(A.total.pct)} da meta · atingiu a meta em ${A.total.meses_atingidos} de ${A.total.meses_com_meta} mês(es)`);
  grafico(doc, A.por_mes.map(m => ({ rotulo: MES_CURTO[Number(m.mes.slice(5)) - 1], meta: m.meta, realizado: m.realizado, pct: m.pct })), 160);
  tabela(doc, [{ t: 'MÊS', w: 24 }, { t: 'META', w: 22, align: 'right' }, { t: 'REALIZADO', w: 22, align: 'right' }, { t: 'DIFERENÇA', w: 20, align: 'right' }, { t: '%', w: 12, align: 'right' }],
    [...A.por_mes.filter(m => m.meta || m.realizado).map(m => [mesNome(m.mes), brl(m.meta), brl(m.realizado), brl(m.realizado - m.meta), pctTxt(m.pct)]),
      { celulas: ['TOTAL DO ANO', brl(A.total.meta), brl(A.total.realizado), brl(A.total.realizado - A.total.meta), pctTxt(A.total.pct)], destaque: true }], { cor: corPct(4), fonte: 8.5 });
  rodape(doc); doc.end();
}
function pdfAnual(res, ano) {
  const A = anual(ano), doc = novoPdf(res, `desempenho-anual-${ano}.pdf`, 'Desempenho anual');
  cabecalho(doc, 'DESEMPENHO ANUAL DA EQUIPE', String(ano));
  secao(doc, `Equipe: ${pctTxt(A.total.pct)} da meta do ano (${brl(A.total.realizado)} de ${brl(A.total.meta)})`);
  grafico(doc, A.por_mes.map(m => ({ rotulo: MES_CURTO[Number(m.mes.slice(5)) - 1], meta: m.meta, realizado: m.realizado, pct: m.pct })), 160);
  secao(doc, 'Por representante no ano');
  tabela(doc, [{ t: 'REPRESENTANTE', w: 30 }, { t: 'META', w: 18, align: 'right' }, { t: 'REALIZADO', w: 18, align: 'right' }, { t: 'DIFERENÇA', w: 18, align: 'right' }, { t: '%', w: 12, align: 'right' }],
    Object.entries(A.por_rep).sort((a, b) => (b[1].pct ?? -1) - (a[1].pct ?? -1)).map(([k, v]) => [k, brl(v.meta), brl(v.realizado), brl(v.realizado - v.meta), pctTxt(v.pct)]), { cor: corPct(4) });
  secao(doc, 'Por linha de produto no ano');
  tabela(doc, [{ t: 'LINHA', w: 30 }, { t: 'META', w: 18, align: 'right' }, { t: 'REALIZADO', w: 18, align: 'right' }, { t: 'DIFERENÇA', w: 18, align: 'right' }, { t: '%', w: 12, align: 'right' }],
    Object.entries(A.por_linha).map(([k, v]) => [k, brl(v.meta), brl(v.realizado), brl(v.realizado - v.meta), pctTxt(v.pct)]), { cor: corPct(4) });
  rodape(doc); doc.end();
}
function csvAno(res, ano) {
  const linhas = db.prepare(`SELECT m.mes, r.nome AS rep, r.tipo, l.nome AS linha, m.meta, m.realizado FROM metas m JOIN representantes r ON r.id = m.rep_id JOIN linhas l ON l.id = m.linha_id
    WHERE substr(m.mes, 1, 4) = ? ORDER BY m.mes, r.ordem, l.ordem`).all(String(ano));
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"', n = v => v == null ? '' : num(v).toFixed(2).replace('.', ',');
  const out = [['Mês', 'Representante', 'Tipo', 'Linha', 'Meta (R$)', 'Realizado (R$)', '% da meta'].map(q).join(';')];
  for (const x of linhas) out.push([mesNome(x.mes), x.rep, x.tipo, x.linha].map(q).concat([n(x.meta), n(x.realizado), q(pctTxt(pct(num(x.realizado), num(x.meta))))]).join(';'));
  res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="metas-${ano}.csv"` });
  res.end('﻿' + out.join('\r\n'));
}

/* ---------------- backup ---------------- */
function fazerBackup(motivo = 'automatico') {
  const nome = `agromaio-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}${motivo === 'manual' ? '-manual' : ''}.db`;
  db.exec(`VACUUM INTO '${path.join(BACKUPS, nome).replace(/'/g, "''")}'`);
  // mantém os 60 mais recentes e o primeiro de cada mês para sempre
  const arqs = fs.readdirSync(BACKUPS).filter(f => /^agromaio-.*\.db$/.test(f)).sort(), primeiro = new Set(), vistos = new Set();
  for (const f of arqs) { const m = f.slice(9, 16); if (!vistos.has(m)) { vistos.add(m); primeiro.add(f); } }
  arqs.slice(0, -60).filter(f => !primeiro.has(f)).forEach(f => { try { fs.unlinkSync(path.join(BACKUPS, f)); } catch { } });
  return { arquivo: nome };
}
function backupDiario() {
  if (!fs.readdirSync(BACKUPS).some(f => f.startsWith('agromaio-' + hoje()))) {
    try { console.log('Backup diário criado:', fazerBackup().arquivo); } catch (e) { console.error('Falha no backup diário:', e.message); }
  }
}

/* ---------------- HTTP ---------------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg' };
function json(res, status, obj) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }
function lerCorpo(req, max = 5e6) {
  return new Promise((ok, falha) => {
    const partes = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > max) { falha(new Erro(413, 'Arquivo muito grande.')); req.destroy(); } else partes.push(c); });
    req.on('end', () => ok(Buffer.concat(partes))); req.on('error', falha);
  });
}
async function corpoJson(req) { const b = await lerCorpo(req); if (!b.length) return {}; try { return JSON.parse(b.toString('utf8')); } catch { throw new Erro(400, 'Dados inválidos.'); } }
function cookies(req) { return Object.fromEntries((req.headers.cookie || '').split(';').map(s => s.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))])); }
const SESSAO_HORAS = 12;
function usuarioDaSessao(req) {
  const t = cookies(req).agro_sessao; if (!t) return null;
  const s = db.prepare('SELECT u.id, u.login, u.nome, u.admin, u.trocar_senha, s.expira FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id WHERE s.token = ? AND u.ativo = 1').get(t);
  if (!s || s.expira < agora()) return null;
  // a sessão vence depois de SESSAO_HORAS sem uso; cada acesso empurra o prazo
  const novo = new Date(Date.now() + SESSAO_HORAS * 36e5).toISOString();
  if (Date.parse(novo) - Date.parse(s.expira) > 10 * 60e3) db.prepare('UPDATE sessoes SET expira = ? WHERE token = ?').run(novo, t);
  return s;
}
const soAdmin = u => { if (!u.admin) throw new Erro(403, 'Somente um administrador pode fazer isso.'); };
const tentativas = new Map(), falhasPorUsuario = new Map();
const ipDe = req => (NUVEM && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress;
const rotas = [];
const rota = (metodo, padrao, fn, publica = false) => rotas.push({ metodo, re: new RegExp('^' + padrao.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn, publica });

rota('POST', '/api/login', async (req, res) => {
  const ip = ipDe(req), t = tentativas.get(ip) || { n: 0, ate: 0 };
  if (t.ate > Date.now()) throw new Erro(429, 'Muitas tentativas. Aguarde 1 minuto e tente de novo.');
  const b = await corpoJson(req), login = txt(b.login).toLowerCase();
  const fu = falhasPorUsuario.get(login) || { n: 0, ate: 0 };
  if (fu.ate > Date.now()) throw new Erro(429, 'Este usuário foi bloqueado por 15 minutos depois de muitas senhas erradas.');
  const u = db.prepare('SELECT * FROM usuarios WHERE login = ? AND ativo = 1').get(login);
  if (!u || !confereSenha(String(b.senha || ''), u.senha_hash)) {
    t.n++; if (t.n >= 5) { t.ate = Date.now() + 60e3; t.n = 0; } tentativas.set(ip, t);
    fu.n++; if (fu.n >= 10) { fu.ate = Date.now() + 15 * 60e3; fu.n = 0; } falhasPorUsuario.set(login, fu);
    throw new Erro(401, 'Usuário ou senha incorretos.');
  }
  tentativas.delete(ip); falhasPorUsuario.delete(login);
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessoes(token, usuario_id, expira) VALUES(?,?,?)').run(token, u.id, new Date(Date.now() + SESSAO_HORAS * 36e5).toISOString());
  db.prepare('DELETE FROM sessoes WHERE expira < ?').run(agora());
  res.setHeader('Set-Cookie', `agro_sessao=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}${NUVEM ? '; Secure' : ''}`);
  log(u.nome, 'entrou');
  json(res, 200, { id: u.id, login: u.login, nome: u.nome, admin: !!u.admin, trocar_senha: !!u.trocar_senha });
}, true);
rota('POST', '/api/logout', async (req, res) => { db.prepare('DELETE FROM sessoes WHERE token = ?').run(cookies(req).agro_sessao || ''); res.setHeader('Set-Cookie', 'agro_sessao=; Path=/; Max-Age=0'); json(res, 200, { ok: true }); }, true);
rota('GET', '/api/me', async (req, res, u) => json(res, 200, { id: u.id, login: u.login, nome: u.nome, admin: !!u.admin, trocar_senha: !!u.trocar_senha }));
rota('POST', '/api/senha', async (req, res, u) => {
  const b = await corpoJson(req);
  if (!confereSenha(String(b.atual || ''), db.prepare('SELECT senha_hash FROM usuarios WHERE id = ?').get(u.id).senha_hash)) throw new Erro(400, 'A senha atual está incorreta.');
  if (String(b.nova || '').length < 6) throw new Erro(400, 'A nova senha precisa ter pelo menos 6 caracteres.');
  db.prepare('UPDATE usuarios SET senha_hash = ?, trocar_senha = 0 WHERE id = ?').run(hashSenha(String(b.nova)), u.id);
  log(u.nome, 'trocou a senha'); json(res, 200, { ok: true });
});
rota('GET', '/api/usuarios-login', async (req, res) => json(res, 200, db.prepare('SELECT login, nome FROM usuarios WHERE ativo = 1 ORDER BY nome').all()), true);
rota('GET', '/api/usuarios', async (req, res, u) => { soAdmin(u); json(res, 200, db.prepare('SELECT id, login, nome, admin, ativo FROM usuarios ORDER BY id').all()); });
rota('POST', '/api/usuarios', async (req, res, u) => {
  soAdmin(u);
  const b = await corpoJson(req), nome = txt(b.nome), login = txt(b.login).toLowerCase();
  if (!nome) throw new Erro(400, 'Informe o nome.');
  if (!/^[a-z0-9._-]{3,30}$/.test(login)) throw new Erro(400, 'O usuário deve ter de 3 a 30 letras minúsculas ou números, sem espaços nem acentos.');
  if (String(b.senha || '').length < 6) throw new Erro(400, 'A senha inicial precisa ter pelo menos 6 caracteres.');
  if (db.prepare('SELECT id FROM usuarios WHERE login = ?').get(login)) throw new Erro(400, 'Já existe um usuário com esse login.');
  db.prepare('INSERT INTO usuarios(login, nome, senha_hash, admin, trocar_senha) VALUES(?,?,?,?,1)').run(login, nome, hashSenha(String(b.senha)), b.admin ? 1 : 0);
  log(u.nome, `criou o usuário ${nome}`); json(res, 200, { ok: true });
});
rota('PUT', '/api/usuarios/:id', async (req, res, u, p) => {
  soAdmin(u);
  const id = Number(p.id), b = await corpoJson(req), alvo = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id);
  if (!alvo) throw new Erro(404, 'Usuário não encontrado.');
  const admin = b.admin ? 1 : 0, ativo = b.ativo === false ? 0 : 1;
  if (id === u.id && (!admin || !ativo)) throw new Erro(400, 'Você não pode tirar o seu próprio acesso de administrador nem se desativar.');
  db.prepare('UPDATE usuarios SET nome = ?, admin = ?, ativo = ? WHERE id = ?').run(txt(b.nome) || alvo.nome, admin, ativo, id);
  if (!ativo) db.prepare('DELETE FROM sessoes WHERE usuario_id = ?').run(id);
  log(u.nome, `alterou o usuário ${alvo.nome}`); json(res, 200, { ok: true });
});
rota('POST', '/api/usuarios/:id/redefinir', async (req, res, u, p) => {
  soAdmin(u);
  const b = await corpoJson(req);
  if (String(b.nova || '').length < 6) throw new Erro(400, 'A nova senha precisa ter pelo menos 6 caracteres.');
  db.prepare('UPDATE usuarios SET senha_hash = ?, trocar_senha = 1 WHERE id = ?').run(hashSenha(String(b.nova)), Number(p.id));
  db.prepare('DELETE FROM sessoes WHERE usuario_id = ?').run(Number(p.id));
  log(u.nome, 'redefiniu uma senha'); json(res, 200, { ok: true });
});

rota('GET', '/api/config', async (req, res) => json(res, 200, getConfig()));
rota('GET', '/api/marca', async (req, res) => { const c = getConfig(); json(res, 200, { nome: c.nome, logo: !!c.logo }); }, true);
rota('PUT', '/api/config', async (req, res, u) => {
  soAdmin(u);
  const b = await corpoJson(req);
  for (const k of Object.keys(CONFIG_PADRAO)) if (k !== 'logo' && k in b) setConfig.run(k, txt(b[k]));
  log(u.nome, 'alterou as configurações'); json(res, 200, getConfig());
});
rota('POST', '/api/logo', async (req, res, u) => {
  soAdmin(u);
  const tipo = req.headers['content-type'] || '', ext = tipo.includes('png') ? '.png' : /jpe?g/.test(tipo) ? '.jpg' : null;
  if (!ext) throw new Erro(400, 'Envie a logo em PNG ou JPG.');
  fs.writeFileSync(path.join(DADOS, 'logo' + ext), await lerCorpo(req, 4e6));
  setConfig.run('logo', 'logo' + ext); log(u.nome, 'trocou a logo'); json(res, 200, { ok: true });
});
rota('GET', '/logo', async (req, res) => {
  const lp = logoPath(); if (!lp) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(lp)] || 'image/png', 'Cache-Control': 'no-cache' }); fs.createReadStream(lp).pipe(res);
}, true);

rota('GET', '/api/equipe', async (req, res, u, p, q) => json(res, 200, equipe(q.todos === '1')));
rota('POST', '/api/representantes', async (req, res, u) => { soAdmin(u); json(res, 200, salvarRep(null, await corpoJson(req), u)); });
rota('PUT', '/api/representantes/:id', async (req, res, u, p) => { soAdmin(u); json(res, 200, salvarRep(Number(p.id), await corpoJson(req), u)); });
rota('POST', '/api/linhas', async (req, res, u) => {
  soAdmin(u);
  const b = await corpoJson(req), nome = txt(b.nome);
  if (!nome) throw new Erro(400, 'Informe o nome da linha.');
  if (db.prepare('SELECT id FROM linhas WHERE nome = ? COLLATE NOCASE').get(nome)) throw new Erro(400, 'Já existe uma linha com esse nome.');
  db.prepare('INSERT INTO linhas(nome, ordem) VALUES(?, (SELECT COALESCE(MAX(ordem), 0) + 1 FROM linhas))').run(nome);
  log(u.nome, `criou a linha ${nome}`); json(res, 200, { ok: true });
});
rota('PUT', '/api/linhas/:id', async (req, res, u, p) => {
  soAdmin(u);
  const b = await corpoJson(req), nome = txt(b.nome);
  if (!nome) throw new Erro(400, 'Informe o nome da linha.');
  if (db.prepare('SELECT id FROM linhas WHERE nome = ? COLLATE NOCASE AND id <> ?').get(nome, Number(p.id))) throw new Erro(400, 'Já existe uma linha com esse nome.');
  db.prepare('UPDATE linhas SET nome = ?, ativo = ? WHERE id = ?').run(nome, b.ativo === false ? 0 : 1, Number(p.id));
  log(u.nome, `alterou a linha ${nome}`); json(res, 200, { ok: true });
});
rota('GET', '/api/mes/:mes', async (req, res, u, p) => { if (!mesOk(p.mes)) throw new Erro(400, 'Mês inválido.'); json(res, 200, quadroMes(p.mes)); });
rota('PUT', '/api/mes', async (req, res, u) => json(res, 200, salvarValores(await corpoJson(req), u)));
rota('POST', '/api/mes/:mes/copiar-metas', async (req, res, u, p) => json(res, 200, copiarMetas(p.mes, u)));
rota('PUT', '/api/feedback', async (req, res, u) => {
  const b = await corpoJson(req);
  if (!mesOk(b.mes) || !db.prepare('SELECT id FROM representantes WHERE id = ?').get(Number(b.rep_id))) throw new Erro(400, 'Dados inválidos.');
  db.prepare('INSERT INTO feedbacks(rep_id, mes, texto, atualizado_em, atualizado_por) VALUES(?,?,?,?,?) ON CONFLICT(rep_id, mes) DO UPDATE SET texto = excluded.texto, atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por')
    .run(Number(b.rep_id), b.mes, txt(b.texto), agora(), u.nome);
  json(res, 200, { ok: true });
});
rota('GET', '/api/anual/:ano', async (req, res, u, p, q) => { if (!anoOk(p.ano)) throw new Erro(400, 'Ano inválido.'); json(res, 200, anual(p.ano, Number(q.rep) || null)); });
rota('GET', '/api/pdf/equipe/:mes', async (req, res, u, p) => { if (!mesOk(p.mes)) throw new Erro(400, 'Mês inválido.'); pdfEquipe(res, p.mes); });
rota('GET', '/api/pdf/rep/:id', async (req, res, u, p, q) => { if (!mesOk(q.mes)) throw new Erro(400, 'Mês inválido.'); pdfRep(res, Number(p.id), q.mes, q.mes.slice(0, 4)); });
rota('GET', '/api/pdf/anual/:ano', async (req, res, u, p) => { if (!anoOk(p.ano)) throw new Erro(400, 'Ano inválido.'); pdfAnual(res, p.ano); });
rota('GET', '/api/csv/:ano', async (req, res, u, p) => { if (!anoOk(p.ano)) throw new Erro(400, 'Ano inválido.'); csvAno(res, p.ano); });
rota('GET', '/api/historico', async (req, res, u) => { soAdmin(u); json(res, 200, db.prepare('SELECT * FROM historico ORDER BY id DESC LIMIT 300').all()); });
rota('GET', '/api/backups', async (req, res, u) => { soAdmin(u); json(res, 200, fs.readdirSync(BACKUPS).filter(f => f.endsWith('.db')).sort().reverse().slice(0, 30).map(f => ({ arquivo: f, tamanho: fs.statSync(path.join(BACKUPS, f)).size }))); });
rota('POST', '/api/backups', async (req, res, u) => { soAdmin(u); const r = fazerBackup('manual'); log(u.nome, 'fez backup'); json(res, 200, r); });
rota('GET', '/api/backups/:arquivo', async (req, res, u, p) => {
  soAdmin(u);
  const f = path.basename(decodeURIComponent(p.arquivo)), fp = path.join(BACKUPS, f);
  if (!f.endsWith('.db') || !fs.existsSync(fp)) throw new Erro(404, 'Backup não encontrado.');
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${f}"` }); fs.createReadStream(fp).pipe(res);
});
rota('GET', '/api/saude', async (req, res) => json(res, 200, { ok: true }), true);

// as telas podem estar na pasta public/ ou soltas ao lado do server.js (envio pelo site do GitHub sem pastas)
const TELAS = new Set(['index.html', 'app.js', 'style.css']);
const arquivoTela = f => [path.join(BASE, 'public', f), path.join(BASE, f)].find(p => fs.existsSync(p));
const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Referrer-Policy', 'same-origin');
  if (NUVEM) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  try {
    if (req.method !== 'GET' && req.headers.origin) {
      // bloqueia pedidos que alteram dados vindos de outros sites
      let host = ''; try { host = new URL(req.headers.origin).host; } catch { }
      if (host !== req.headers.host) throw new Erro(403, 'Pedido de outro site recusado.');
    }
    if (url.pathname.startsWith('/api/') || url.pathname === '/logo') {
      const r = rotas.find(r => r.metodo === req.method && r.re.test(url.pathname));
      if (!r) throw new Erro(404, 'Rota não encontrada.');
      let u = null;
      if (!r.publica) { u = usuarioDaSessao(req); if (!u) throw new Erro(401, 'Faça login para continuar.'); }
      await r.fn(req, res, u, url.pathname.match(r.re).groups || {}, Object.fromEntries(url.searchParams));
      return;
    }
    const f = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    const fp = TELAS.has(f) ? arquivoTela(f) : null;
    if (!fp) { res.writeHead(404); return res.end('Não encontrado'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)], 'Cache-Control': 'no-cache' });
    fs.createReadStream(fp).pipe(res);
  } catch (e) {
    if (!(e instanceof Erro)) console.error(e);
    if (res.headersSent) return res.end();
    json(res, e.status || 500, { erro: e instanceof Erro ? e.message : 'Erro interno. Tente de novo.' });
  }
});
servidor.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `A porta ${PORT} já está em uso.` : e); process.exit(1); });
servidor.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  Agromaio — sistema de metas no ar em http://localhost:${PORT}\n  Dados em: ${DADOS}\n`);
  backupDiario(); setInterval(backupDiario, 36e5);
});
const fechar = () => { try { db.close(); } catch { } process.exit(0); };
process.on('SIGINT', fechar); process.on('SIGTERM', fechar);
