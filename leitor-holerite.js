/* Leitor de recibo de pagamento (foto → campos do Holerite).
   Feito no molde do recibo "Recibo de Pagamento (Folha de Pagamento)" com códigos 011/049/050/053/060/061/100/310/320.
   Os valores em R$ são a fonte principal (o OCR lê melhor números com centavos); horas e dias saem dos valores
   e são conferidos com a referência impressa quando ela foi lida. */
(function (root) {
  'use strict';
  const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  // ordem importa: 053 antes de 050; 320 exclui a linha de indenização (100)
  const ITENS = [
    { cod: '011', re: /sal.rio.{0,3}base/i },
    { cod: '049', re: /descanso|semanal\s*remun/i },
    { cod: '053', re: /hrs?\.?\s*reduz|not\.?\s*hrs/i },
    { cod: '050', re: /adicional\s*no|noturno\s*20/i },
    { cod: '060', re: /extra\s*5\s*0/i },
    { cod: '061', re: /extra\s*1\s*0\s*0/i },
    { cod: '100', re: /indeniza/i },
    { cod: '310', re: /\|\s*[il1|]?n\s*ss\b|\binss\b|\bpess\b/i },
    { cod: '320', re: /vale.{0,2}transporte/i, nao: /indeniza/i }
  ];
  const REMUN = ['049', '050', '053', '060', '061'];
  const MONEY = /(\d{1,3}(?:\.\d{3})+|\d{1,4}),(\d{2})(?!\d)/g;

  const sem = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
  const num = (i, d) => Number(i.replace(/\./g, '') + '.' + d);
  const r2 = x => Math.round((x + Number.EPSILON) * 100) / 100;
  const quase = (a, b, tol = 0.021) => a != null && b != null && Math.abs(a - b) <= tol;
  function dinheiro(linha) { const v = []; let m; MONEY.lastIndex = 0; while ((m = MONEY.exec(linha))) v.push({ v: num(m[1], m[2]), i: m.index }); return v; }
  function itemDa(linha) { for (const it of ITENS) if (it.re.test(linha) && !(it.nao && it.nao.test(linha))) return it.cod; return null; }
  function refDa(cod, linha) {
    if (cod === '011' || cod === '049' || cod === '100') { const m = linha.match(/(\d{1,2})\s*d\s*i\s*a/i); return m ? { dias: Number(m[1]) } : null; }
    if (cod === '053') { const t = dinheiro(linha); return t.length >= 2 ? { dec: t[t.length - 2].v } : null; }
    if (cod === '050' || cod === '060' || cod === '061') {
      const resto = linha.replace(/(noturno|extra)\s*\d+\s*%/i, ''); // tira o "50%"/"100%"/"20%" do nome
      // "21h55min" ou só "33h" — sem "min", o número depois do h é o valor em R$, não minutos
      const m = resto.match(/(\d{1,3})\s*h\s*(\d{1,2})\s*m\s*i\s*n/i) || resto.match(/(\d{1,3})\s*h(?![a-z])/i);
      if (m) { const min = m[2] ? Number(m[2]) : 0; if (min < 60) return { horas: Number(m[1]) + min / 60 }; }
    }
    return null;
  }

  function lerTexto(texto) {
    const linhas = texto.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const out = { descSeq: [], porLinha: {}, refs: {}, valSeq: [] };
    // competência
    const comp = sem(texto.toLowerCase()).match(/(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s*de\s*(20\d\d)/);
    if (comp) out.competencia = comp[2] + '-' + String(MESES.indexOf(comp[1]) + 1).padStart(2, '0');
    // empresa / funcionário / cargo (opcionais)
    const emp = texto.match(/([A-ZÀ-Ú][A-ZÀ-Ú&.\- ]{4,}(?:LTDA|S\/A|S\.A\.|ME|EIRELI|EPP))\b/);
    if (emp) out.empresa = emp[1].trim();
    const func = texto.match(/\b\d{5,6}\s+([A-ZÀ-Ú]{2,}(?:\s+[A-ZÀ-Ú]{2,}){1,5})/);
    if (func) out.funcionario = func[1].trim();
    const cargo = texto.match(/\b([A-ZÀ-Ú]{4,}\(A\))/);
    if (cargo) out.cargo = cargo[1];

    let ini = linhas.findIndex(l => /discrimina/i.test(l)); if (ini < 0) ini = 0;
    let fim = linhas.findIndex(l => /total\s*de\s*proventos/i.test(l)); if (fim < 0) fim = linhas.length;
    for (let k = ini; k < fim; k++) {
      const l = linhas[k], cod = itemDa(l), t = dinheiro(l);
      if (cod && !out.descSeq.includes(cod)) {
        out.descSeq.push(cod);
        const ref = refDa(cod, l); if (ref) out.refs[cod] = ref;
        // referência decimal do 053 (ex.: 3,05) não é o valor
        const vals = cod === '053' && t.length < 2 ? [] : t;
        if (vals.length) out.porLinha[cod] = vals[vals.length - 1].v;
      }
      if (t.length) out.valSeq.push(t[t.length - 1].v);
    }
    // totais do rodapé
    const iTot = linhas.findIndex(l => /total\s*de\s*proventos/i.test(l));
    if (iTot >= 0) {
      const t = [...dinheiro(linhas[iTot]), ...dinheiro(linhas[iTot + 1] || '')];
      if (t.length >= 2) { out.totProv = t[0].v; out.totDesc = t[1].v; }
    }
    const iSal = linhas.findIndex(l => /contratual/i.test(l));
    if (iSal >= 0) {
      const t = [];
      for (let k = iSal; k < Math.min(linhas.length, iSal + 4); k++) t.push(...dinheiro(linhas[k]).map(x => x.v));
      // base INSS = base FGTS (aparece duas vezes); FGTS = 8% da base; o que sobra é o salário contratual
      const dup = t.find((v, i) => t.indexOf(v) !== i);
      if (dup) {
        out.baseInss = dup;
        const resto = t.filter(v => v !== dup && !quase(v, r2(dup * 0.08)));
        if (resto.length) out.salario = resto[0];
      } else if (t.length >= 2) { out.salario = t[0]; out.baseInss = t[1]; }
    }
    return out;
  }

  // Junta várias leituras da mesma foto (ex.: endireitada e ampliada): o primeiro valor encontrado vale.
  function juntar(lidos) {
    const j = { descSeq: [], porLinha: {}, refs: {}, seqs: [] };
    for (const l of lidos) {
      ['competencia', 'empresa', 'funcionario', 'cargo', 'salario', 'baseInss', 'totProv', 'totDesc'].forEach(k => { if (j[k] == null && l[k] != null) j[k] = l[k]; });
      if (l.descSeq.length > j.descSeq.length) j.descSeq = l.descSeq;
      Object.keys(l.refs).forEach(k => { if (!j.refs[k]) j.refs[k] = l.refs[k]; });
      Object.keys(l.porLinha).forEach(k => { if (j.porLinha[k] == null) j.porLinha[k] = l.porLinha[k]; });
      j.seqs.push({ desc: l.descSeq, vals: l.valSeq });
    }
    return j;
  }

  // Alinha a coluna de valores com as descrições, aceitando até 2 sobras de um lado (linha lida a mais ou a menos).
  function alinhamentos(desc, vals) {
    const out = [], dif = vals.length - desc.length;
    if (Math.abs(dif) > 2) return out;
    const tira = (arr, n) => { if (n === 0) return [arr]; const r = []; for (let i = 0; i < arr.length; i++) tira(arr.slice(0, i).concat(arr.slice(i + 1)), n - 1).forEach(x => r.push(x)); return r; };
    if (dif >= 0) tira(vals, dif).forEach(vs => { const m = {}; desc.forEach((c, i) => { m[c] = vs[i]; }); out.push(m); });
    else tira(desc, -dif).forEach(ds => { const m = {}; ds.forEach((c, i) => { m[c] = vals[i]; }); out.push(m); });
    return out;
  }

  // Monta os campos do app. lidos: leituras (lerTexto) da mesma foto.
  // opts: { divisor, salario (da tela), passagem (ida+volta), diasDoMes(comp), calcInss(base) }
  function montar(lidos, opts) {
    if (!Array.isArray(lidos)) lidos = [lidos];
    const lido = juntar(lidos);
    const cands = [{ nome: 'linha', vals: { ...lido.porLinha } }];
    lido.seqs.forEach(s => alinhamentos(s.desc, s.vals).forEach(v => cands.push({ nome: 'sequencia', vals: v })));
    const rs = cands.map(c => avaliar(c, lido, opts));
    rs.sort((a, b) => (b.confere - a.confere) || (b.qtd - a.qtd));
    return rs[0];
  }

  function avaliar(t, lido, opts) {
    const v = { ...t.vals }, avisos = [];
    const salario = lido.salario || (lido.refs['011'] && lido.refs['011'].dias === 30 && v['011']) || opts.salario || null;
    if (!salario) return { confere: 0, qtd: 0, campos: {}, avisos: ['Não encontrei o salário no recibo.'] };
    if (lido.totProv && lido.baseInss) v['100'] = r2(lido.totProv - lido.baseInss); // VT = proventos − base INSS
    const baseInss = lido.baseInss || (lido.totProv && v['100'] ? r2(lido.totProv - v['100']) : null);

    // divisor: o da tela, ou o que explica as horas impressas
    let divisor = opts.divisor || 220;
    const amostras = [['060', 1.5], ['061', 2], ['050', 0.2]].filter(([c]) => lido.refs[c] && lido.refs[c].horas && v[c]);
    if (amostras.length) {
      const melhor = [220, 200, 180, 150].map(d => ({ d, erro: amostras.reduce((a, [c, f]) => a + Math.abs(lido.refs[c].horas * salario / d * f - v[c]), 0) })).sort((a, b) => a.erro - b.erro)[0];
      if (melhor.erro < 0.03 * amostras.length) divisor = melhor.d;
    }
    const vh = salario / divisor, vh220 = salario / 220;
    const TAXA = { '050': vh * 0.2, '053': vh220 * 1.8, '060': vh * 1.5, '061': vh * 2 };
    // valor ilegível mas referência lida: calcula o valor pela referência
    Object.keys(TAXA).forEach(c => {
      const ref = lido.refs[c]; const q = ref && (ref.horas != null ? ref.horas : ref.dec);
      if (v[c] == null && q != null && lido.descSeq.includes(c)) { v[c] = r2(q * TAXA[c]); avisos.push(`Código ${c}: valor calculado pela referência impressa.`); }
    });
    // uma única verba sem valor: sai da diferença para a base do INSS
    let porDiferenca = false;
    const faltando = lido.descSeq.filter(c => REMUN.includes(c) && v[c] == null);
    if (faltando.length === 1 && baseInss) {
      const resto = r2(baseInss - salario - REMUN.filter(c => c !== faltando[0]).reduce((a, c) => a + (v[c] || 0), 0));
      if (resto > 0) { v[faltando[0]] = resto; porDiferenca = true; avisos.push(`Código ${faltando[0]}: valor calculado pela base do INSS.`); }
    }

    const campos = { salario, divisor };
    if (lido.competencia) campos.competencia = lido.competencia;
    ['empresa', 'funcionario', 'cargo'].forEach(k => { if (lido[k]) campos[k] = lido[k]; });
    const horas = (c, f) => {
      if (!v[c]) return 0;
      const ref = lido.refs[c] && lido.refs[c].horas;
      if (ref != null && quase(r2(ref * vh * f), v[c])) return ref;
      return Math.round(v[c] / (vh * f) * 60) / 60;
    };
    campos.horas50 = horas('060', 1.5);
    campos.horas100 = horas('061', 2);
    campos.horasNoturnas = horas('050', 0.2);
    if (v['053']) {
      const ref = lido.refs['053'] && lido.refs['053'].dec;
      campos.horasReduz = ref != null && quase(r2(ref * TAXA['053']), v['053']) ? ref : r2(v['053'] / TAXA['053']);
    } else campos.horasReduz = 0;
    // dias de DSR: referência impressa, ou pela conta DSR = variáveis ÷ (dias do mês − DSR) × DSR
    const variaveis = r2(['050', '053', '060', '061'].reduce((a, c) => a + (v[c] || 0), 0));
    const dm = opts.diasDoMes ? opts.diasDoMes(campos.competencia) : 30;
    if (lido.refs['049']) campos.dsrDias = lido.refs['049'].dias;
    else if (v['049'] && variaveis) campos.dsrDias = Math.round(v['049'] * dm / (variaveis + v['049']));
    if (v['100']) {
      campos.vtValor = v['100'];
      const p = opts.passagem;
      if (p > 0 && Math.abs(v['100'] / p - Math.round(v['100'] / p)) < 0.001) campos.diasVT = Math.round(v['100'] / p);
      else avisos.push(`Vale-transporte de R$ ${v['100'].toFixed(2).replace('.', ',')}: confira os dias e o valor da passagem.`);
    }

    // conferência — qualquer falha zera a confiança
    const base = r2(salario + REMUN.reduce((a, c) => a + (v[c] || 0), 0));
    // testes que decidem (base do INSS, DSR); INSS e VT descontados só somam pontos — uma troca entre 310 e 320 não muda os campos
    const testes = [];
    if (baseInss) testes.push(quase(base, baseInss));
    if (campos.dsrDias && v['049'] && variaveis) testes.push(quase(r2(variaveis / (dm - campos.dsrDias) * campos.dsrDias), v['049']));
    REMUN.forEach(c => { if (v[c] != null && v[c] < 0) testes.push(false); });
    let bonus = 0;
    if (v['310'] && opts.calcInss && quase(opts.calcInss(base, campos.competencia), v['310'])) bonus++;
    if (v['320'] && quase(r2(salario * 0.06), v['320'])) bonus++;
    const ok = testes.filter(Boolean).length;
    let confere = testes.length && ok === testes.length ? (porDiferenca ? 1 : 2) + (ok + bonus) / 10 : 0;
    if (!testes.length) confere = 0.5;
    campos.divisorDoRecibo = amostras.length > 0; // divisor confirmado pelas horas impressas
    return { estrategia: t.nome, confere, qtd: Object.keys(v).length, campos, valores: v, baseCalculada: base, baseRecibo: baseInss, totProv: lido.totProv, testes: testes.length, avisos };
  }

  const api = { lerTexto, montar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LeitorHolerite = api;
})(typeof window !== 'undefined' ? window : globalThis);
