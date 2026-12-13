// Gist text engine: plain, deterministic code shared by the page script (summaries), the service worker
// (search) and the popup. No AI, no network: word lists, suffix rules, counting and a small TextRank.
// Portuguese words below are matching data (stopwords, month names), not interface text.
(() => {
  "use strict";
  const slowFold = s => String(s || "").toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "");
  // Words repeat a lot: remember folded words and stems (bounded caches).
  const cached = (fn, max = 40000) => {
    let memo = new Map();
    return w => {
      let v = memo.get(w);
      if (v === undefined) { if (memo.size >= max) memo = new Map(); v = fn(w); memo.set(w, v); }
      return v;
    };
  };
  const foldWord = cached(slowFold);
  const fold = s => { s = String(s || ""); return s.length <= 40 ? foldWord(s) : slowFold(s); };
  const set = s => new Set(fold(s).split(/\s+/).filter(Boolean));

  // ---------- Word lists (accent-free, lowercase) ----------
  const STOP_PT = set(`a ao aos aquela aquelas aquele aqueles aquilo as ate com como contra da das de dela delas dele deles depois
    desde do dos durante e ela elas ele eles em entre era eram essa essas esse esses esta estas estava estavam este estes estou eu foi
    fomos for foram fosse fossem fui ha isso isto ja la lhe lhes mais mas me mesma mesmas mesmo mesmos meu meus minha minhas muita
    muitas muito muitos na nao nas nem nessa nesse nesta neste no nos nossa nossas nosso nossos num numa o os ou para pela pelas pelo
    pelos perante pois por porque qual quais quando quanto que quem se seja sejam sem ser sera serao seria seriam seu seus si so sob
    sobre sua suas tambem tao te tem temos tenho ter teu teus teve tinha tinham toda todas todo todos tu tua tuas um uma umas uns voce
    voces vos ainda assim cada onde ai aqui ali entao enquanto apenas logo apos pra pro pras pros dum duma nele nela neles nelas deste
    desta destes destas desse dessa desses dessas disso disto daquele daquela daquilo estar estive esteve estiveram estao houve haver
    havia sido sendo tendo feito pode podem poderia poder deve devem dever outro outra outros outras qualquer tal tais tanto tanta
    tantos tantas vai vao ir lo los las del el`);
  const STOP_EN = set(`a about above after again against all am an and any are as at be because been before being below between
    both but by can could did do does doing down during each few for from further had has have having he her here hers herself him
    himself his how i if in into is it its itself just me more most my myself no nor not now of off on once only or other our ours
    ourselves out over own same she should so some such than that the their theirs them themselves then there these they this those
    through to too under until up very was we were what when where which while who whom why will with would you your yours yourself
    yourselves also may might must shall upon us via per within without although though however among since whether yet another
    every many much often still even well back get got make made like let its it's don't doesn't isn't can't won't i'm you're
    they're we're that's there's what's let's`);
  // "São" in "São Paulo" is a name; lowercase "são" is the verb.
  const LOWER_ONLY = new Set(["sao"]);
  // Vague words: kept in the search index, left out of key terms and summary weights.
  const GENERIC = set(`ano anos dia dias mes meses semana semanas vez vezes forma formas parte partes caso casos tipo tipos coisa
    coisas exemplo exemplos pessoa pessoas tempo numero grande grandes maior maiores menor novo nova novos novas primeiro primeira
    primeiros primeiras segundo segunda terceiro ultimo ultima ultimos bem sempre nunca cerca mil milhao milhoes bilhao bilhoes reais
    hoje ontem amanha agora fazer faz feito feita disse diz dizem afirmou informou explicou acordo conforme veja leia ver alem lado meio final inicio total
    bom boa melhor pior importante possivel geral maneira modo relacao respeito seguinte seguintes fato lugar momento afirma segundo
    year years day days month months week weeks time times way part parts case cases type types kind thing things example examples
    people person number new old first second third last next more most said says say told according use used uses using makes
    gets one two three four five six see seen good great big small large high low long around including include includes would
    could should percent million billion thousand today yesterday tomorrow here etc e.g i.e usually several various able given lot
    lots little less least whole across along know need want way ways something anything nothing set sets`);
  // Words people use when asking, dropped from search queries.
  const QUERY_STOP = set(`where did see saw seen read page pages site sites find found that article about onde vi li lido lida
    pagina paginas aquele aquela aquilo sobre achei encontrei artigo materia tinha um uma what which`);

  const isStop = (f, original) => (STOP_PT.has(f) || STOP_EN.has(f) ||
    (LOWER_ONLY.has(f) && !/^\p{Lu}/u.test(original || "")));

  // ---------- Tokens ----------
  // Words with inner dots, apostrophes and hyphens ("node.js", "don't", "covid-19"), plus "c++" and "c#".
  const WORD = /[\p{L}\p{N}]+(?:['’.\-][\p{L}\p{N}]+)*(?:\+\+|#(?![\p{L}\p{N}]))?/gu;
  function tokens(text) {
    const out = [];
    for (const m of String(text || "").matchAll(WORD)) out.push({w:m[0], f:fold(m[0]).replace(/’/g, "'"), i:m.index});
    return out;
  }
  const hasLetter = f => /\p{L}/u.test(f);

  // ---------- Light stemmers (same rules for indexing and for queries) ----------
  function enStem(w) {
    if (w.length < 4 || /\d/.test(w)) return w;
    if (w.endsWith("'s")) w = w.slice(0, -2);
    if (/ies$/.test(w) && w.length > 4) w = w.slice(0, -3) + "y";
    else if (/ied$/.test(w) && w.length > 4) w = w.slice(0, -3) + "y";
    else if (/sses$/.test(w)) w = w.slice(0, -2);
    else if (/(?:ch|sh|x|z)es$/.test(w)) w = w.slice(0, -2);
    else if (/s$/.test(w) && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
    for (const suffix of ["ingly", "edly", "ing", "ed"]) {
      if (!w.endsWith(suffix)) continue;
      const rest = w.slice(0, -suffix.length);
      if (rest.length >= 2 && /[aeiouy]/.test(rest)) { w = /([bdfgmnprt])\1$/.test(rest) ? rest.slice(0, -1) : rest; }
      break;
    }
    for (const [from, to] of [["ational", "ate"], ["ization", "ize"], ["fulness", "ful"], ["iveness", "ive"], ["ousness", "ous"],
      ["ness", ""], ["ment", ""]]) {
      if (w.endsWith(from) && w.length - from.length >= 4) { w = w.slice(0, -from.length) + to; break; }
    }
    if (w.length > 3 && w.endsWith("e")) w = w.slice(0, -1);
    return w;
  }
  const PT_VERB = ["aremos", "eremos", "iremos", "assem", "essem", "issem", "ariam", "eriam", "iriam", "avam", "aram", "eram", "iram",
    "arem", "erem", "irem", "ando", "endo", "indo", "ados", "adas", "idos", "idas", "ado", "ada", "ido", "ida", "ava", "ar", "er",
    "ir", "ou", "am", "em", "ei", "eu", "iu"];
  function ptStem(w) {
    if (w.length < 4 || /\d/.test(w)) return w;
    if (/(?:oes|aes)$/.test(w)) w = w.slice(0, -3) + "ao";
    else if (/ais$/.test(w) && w.length > 4) w = w.slice(0, -2) + "l";
    else if (/veis$/.test(w)) w = w.slice(0, -4) + "vel";
    else if (/eis$/.test(w) && w.length > 5) w = w.slice(0, -3) + "el";
    else if (/ois$/.test(w) && w.length > 4) w = w.slice(0, -3) + "ol";
    else if (/ns$/.test(w)) w = w.slice(0, -2) + "m";
    else if (/[rzl]es$/.test(w) && w.length > 5) w = w.slice(0, -2);
    else if (/s$/.test(w) && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
    if (w.endsWith("mente") && w.length > 7) w = w.slice(0, -5);
    const small = /(?:zinh|inh)[oa]$/.exec(w);
    if (small && w.length - small[0].length >= 3) w = w.slice(0, -small[0].length);
    let done = false;
    for (const suffix of ["amento", "imento", "mento", "acao", "icao", "cao", "idade", "dade"]) {
      if (w.endsWith(suffix) && w.length - suffix.length >= 3) { w = w.slice(0, -suffix.length); done = true; break; }
    }
    if (!done) for (const suffix of PT_VERB) {
      if (w.endsWith(suffix) && w.length - suffix.length >= 3) { w = w.slice(0, -suffix.length); break; }
    }
    if (w.length > 3 && /[aeo]$/.test(w)) w = w.slice(0, -1);
    return w;
  }
  const ptStemCached = cached(ptStem), enStemCached = cached(enStem);
  const stem = (f, lang) => lang === "pt" ? ptStemCached(f) : enStemCached(f);
  // Hyphenated words are also indexed by their parts ("segunda-feira" -> "segunda", "feira").
  const parts = f => f.includes("-") ? [f, ...f.split("-").filter(p => p.length > 1)] : [f];

  // ---------- Language (stopword counts) ----------
  const PT_ONLY = set(`nao uma os ao ele das dos tem seu sua ou muito ha ja tambem pelo pela isso ela depois sem aos quem nas esse
    eles estao voce essa num nem suas meu minha numa pelos elas havia seja tenho lhe deles essas esses pelas fosse dele sao pode na em
    com mais foi da`);
  const EN_ONLY = set(`the of and to in is that it was for on are with his they be at have this from by not but what all were
    when we there can an your which their if will each about how up out them then she many some these would other into has her two
    like him could than been its who now my over did down only way most just where through after very`);
  const ES_ONLY = set("el los las del con una es en lo y pero muy fue hay tambien ya sus esta");
  function language(text, hint = "") {
    let pt = 0, en = 0, es = 0, total = 0;
    const re = /[\p{L}']+/gu;
    for (let m = re.exec(text); m && total < 3000; m = re.exec(text)) {
      const f = fold(m[0]); total++;
      if (PT_ONLY.has(f)) pt++;
      if (EN_ONLY.has(f)) en++;
      if (ES_ONLY.has(f)) es++;
    }
    const h = /^pt/i.test(hint) ? "pt" : /^en/i.test(hint) ? "en" : "";
    if (total < 25) return h || (pt > en ? "pt" : en > pt ? "en" : "other");
    if (pt >= 3 && pt > en * 1.5 && pt > es * 1.2 && pt / total > 0.04) return "pt";
    if (en >= 3 && en > pt * 1.5 && en > es * 1.2 && en / total > 0.06) return "en";
    return h && (h === "pt" ? pt : en) >= 3 ? h : "other";
  }

  // ---------- Sentences ----------
  // Never a sentence end: titles, Latin and Portuguese abbreviations, initials.
  const ABBREV = set(`sr sra srta srs dr dra drs prof profa eng arq adv gen cel sen dep pres mr mrs ms mx st jr rev hon gov lt col
    sgt capt cmdr fr sto sta exmo exma ilmo ilma av al pca tv rod e.g i.e p.ex ex cf vs approx aprox pag pp vol fig tel art obs op
    ref ca et dept depto min max abr`);
  // Not an end when a number follows: "Jan. 15", "nº. 3", "cap. 2".
  const BEFORE_NUMBER = set(`no n nº num cap sec item jan feb fev mar apr mai may jun jul aug ago sep set sept oct out nov dec dez
    seg ter qua qui sex sab dom mon tue wed thu fri sat sun r`);
  function isBoundary(text, at, punct, next) {
    const c = next[0] || "";
    const opener = /^["'“‘«(\[¿¡]/.test(c);
    const startsUpper = /\p{Lu}/u.test(opener ? next[1] || "" : c), startsDigit = /\d/.test(opener ? next[1] || "" : c);
    if (!startsUpper && !startsDigit && !/[•▪–—-]/.test(c)) return false;
    if (punct !== ".") return true;
    const word = /([\p{L}\p{N}.º]+)$/u.exec(text.slice(Math.max(0, at - 24), at))?.[1] || "";
    const f = fold(word).replace(/^\.+/, "");
    if (/^\p{L}$/u.test(word)) return false;                     // initials: "J. K. Rowling"
    if (ABBREV.has(f)) return false;
    if (startsDigit && BEFORE_NUMBER.has(f)) return false;
    if (/^(?:\p{L}\.){1,4}\p{L}$/u.test(word) && word.length <= 9) return false; // "U.S.", "p.ex."
    return true;
  }
  function sentences(text) {
    const out = [];
    for (const line of String(text || "").split(/\n+/)) {
      const s = line.replace(/\s+/g, " ").trim();
      if (!s) continue;
      const re = /([.!?…]+|[。！？])(["'”’»)\]]*)(\s+)(?=\S)/g;
      let start = 0;
      for (let m = re.exec(s); m; m = re.exec(s)) {
        const punct = m[1].length > 1 && /^\.+$/.test(m[1]) ? "…" : m[1][0];
        if (!/[。！？]/.test(punct) && !isBoundary(s, m.index, punct, s.slice(re.lastIndex, re.lastIndex + 2))) continue;
        const piece = s.slice(start, m.index + m[1].length + m[2].length).trim();
        if (piece) out.push(piece);
        start = re.lastIndex;
      }
      const tail = s.slice(start).trim();
      if (tail) out.push(tail);
    }
    return out;
  }

  // ---------- Summary, key terms, terms for search ----------
  const BOILERPLATE = /cookie|newsletter|assine|assinante|inscreva-se|subscribe|sign up|log in|leia (?:tambem|mais)|read more|click here|clique aqui|direitos reservados|rights reserved|copyright|©|publicidade|advertisement|compartilh|share this|siga o |follow us|baixe o app|download the app|termos de uso|terms of (?:use|service)|politica de privacidade|privacy policy|veja (?:tambem|mais)|see also|saiba mais|learn more|skip to|pular para|this article is about|para outros usos|para outros significados/;
  // Photo credits and captions: "Preços sobem — Foto: Arte/g1".
  const CAPTION = /[—–-]\s*(?:Foto|Fotos|Imagem|Photo|Image|Crédito|Credit|Reprodução|Divulgação|Getty Images)\s*:|\((?:Foto|Imagem|Photo|Image|Reprodução)\s*:/i;
  const DANGLING = /^(?:but|however|also|this|these|that|it|he|she|they|so|and|mas|porem|no entanto|alem disso|isso|isto|ele|ela|eles|elas|e |entao)\b/;

  // blocks: [{type:"p"|"li"|"quote"|"h", text}] in page order. Returns the summary, key terms and the search terms.
  function analyze({title = "", blocks = [], hint = "", maxTerms = 300, maxWords = 12000} = {}) {
    const textBlocks = blocks.filter(b => b.type !== "h" && b.text);
    const all = textBlocks.map(b => b.text).join("\n");
    const lang = language(all || title, hint);
    const isContent = t => !isStop(t.f, t.w) && hasLetter(t.f) && t.f.length > 1;
    const stemOf = f => stem(f, lang);
    const titleStems = new Set(tokens(title).filter(isContent).map(t => stemOf(t.f)));
    const headStems = new Set(blocks.filter(b => b.type === "h").flatMap(b => tokens(b.text).filter(isContent).map(t => stemOf(t.f))));

    // Sentences with their place in the page.
    const list = [];
    let para = 0, words = 0;
    const termCount = new Map(), termFirst = new Map(), surface = new Map(), spread = new Map();
    for (const b of textBlocks) {
      if (words > maxWords) break;
      const pieces = sentences(b.text);
      const seenHere = new Set();
      pieces.forEach((text, k) => {
        const toks = tokens(text);
        words += toks.length;
        const content = toks.filter(isContent);
        for (const t of content) {
          const s = stemOf(t.f);
          termCount.set(s, (termCount.get(s) || 0) + 1);
          if (!termFirst.has(s)) termFirst.set(s, termFirst.size);
          if (t.f.includes("-")) for (const p of parts(t.f).slice(1)) {
            const ps = stemOf(p);
            termCount.set(ps, (termCount.get(ps) || 0) + 1);
            if (!termFirst.has(ps)) termFirst.set(ps, termFirst.size);
          }
          if (GENERIC.has(t.f) || /^\d/.test(t.f)) continue;
          let forms = surface.get(s);
          if (!forms) surface.set(s, forms = new Map());
          forms.set(t.w, (forms.get(t.w) || 0) + 1);
          if (!seenHere.has(s)) { seenHere.add(s); spread.set(s, (spread.get(s) || 0) + 1); }
        }
        list.push({text, para, k, toks, stems:new Set(content.filter(t => !GENERIC.has(t.f)).map(t => stemOf(t.f))), n:toks.length});
      });
      para++;
    }
    const weightOf = new Map();
    let maxTf = 1;
    for (const [s, forms] of surface) { const n = [...forms.values()].reduce((a, b) => a + b, 0); weightOf.set(s, n); maxTf = Math.max(maxTf, n); }

    const candidates = list.filter(s => s.n >= 5 && s.text.length <= 700 && !CAPTION.test(s.text) && !(s.n < 30 && BOILERPLATE.test(fold(s.text))));
    const summary = pick(candidates, {weightOf, maxTf, titleStems, headStems, paras:para});
    const keyTerms = keyPhrases(list, {surface, weightOf, spread, titleStems, headStems, lang, isContent, stemOf, words});
    const bodyTerms = [...termCount].sort((a, b) => b[1] - a[1] || termFirst.get(a[0]) - termFirst.get(b[0]))
      .filter(([s]) => s.length > 1 && s.length <= 40).slice(0, maxTerms);
    return {lang, words, minutes:Math.max(1, Math.round(words / 220)), summary, keyTerms, bodyTerms,
      little:words < 90 || candidates.length < 2};
  }
  function pick(cands, {weightOf, maxTf, titleStems, headStems, paras}) {
    const n = cands.length;
    if (!n) return [];
    // TextRank over the first 250 sentences: word-overlap graph (sorted stem ids), 25 power iterations.
    const R = Math.min(n, 250), rank = new Float64Array(n);
    if (R > 2) {
      const ids = new Map();
      const vec = cands.slice(0, R).map(c => Int32Array.from([...c.stems].map(st => { let k = ids.get(st); if (k === undefined) ids.set(st, k = ids.size); return k; })).sort());
      const logs = vec.map(v => Math.log(Math.max(v.length, 1)));
      const edges = Array.from({length:R}, () => []), out = new Float64Array(R);
      for (let i = 0; i < R; i++) {
        const a = vec[i];
        if (a.length < 2) continue;
        for (let j = i + 1; j < R; j++) {
          const b = vec[j];
          if (b.length < 2) continue;
          let common = 0, x = 0, y = 0;
          while (x < a.length && y < b.length) { if (a[x] === b[y]) { common++; x++; y++; } else if (a[x] < b[y]) x++; else y++; }
          if (!common) continue;
          const v = common / (logs[i] + logs[j]);
          edges[i].push(j, v); edges[j].push(i, v); out[i] += v; out[j] += v;
        }
      }
      let ws = new Float64Array(R).fill(1 / R);
      for (let it = 0; it < 25; it++) {
        const next = new Float64Array(R).fill(0.15 / R);
        for (let j = 0; j < R; j++) {
          if (!out[j]) continue;
          const share = 0.85 * ws[j] / out[j], e = edges[j];
          for (let k = 0; k < e.length; k += 2) next[e[k]] += e[k + 1] * share;
        }
        ws = next;
      }
      let top = 0;
      for (let i = 0; i < R; i++) if (ws[i] > top) top = ws[i];
      for (let i = 0; i < R; i++) rank[i] = top ? ws[i] / top : 0;
    }
    const tfRaw = cands.map(s => { let v = 0; for (const st of s.stems) v += (weightOf.get(st) || 0) / maxTf; return v / Math.sqrt(Math.max(4, s.n)); });
    const tfTop = Math.max(...tfRaw) || 1;
    const scored = cands.map((s, i) => {
      let title = 0, head = 0;
      for (const st of s.stems) { if (titleStems.has(st)) title++; else if (headStems.has(st)) head++; }
      const overlap = Math.min(1, (title + head * 0.3) / Math.max(2, Math.min(titleStems.size, 6)));
      let pos = 0.4 * Math.max(0, 1 - s.para / Math.max(8, paras * 0.6));
      if (i === 0) pos += 0.4;
      if (s.k === 0) pos += 0.25;
      const len = s.n < 7 ? 0.3 : s.n < 10 ? 0.75 : s.n <= 40 ? 1 : s.n <= 60 ? 0.8 : 0.5;
      const f = fold(s.text);
      let penalty = 1;
      if (/:\s*$/.test(s.text)) penalty *= 0.4;
      // A sentence that only repeats the title (a headline echoed in the body) tells nothing new.
      if (titleStems.size >= 3 && title >= titleStems.size * 0.8 && s.stems.size <= title + 2) penalty *= 0.05;
      if (/\?\s*["'”’)]*$/.test(s.text)) penalty *= 0.7;
      if (/https?:|www\./.test(f)) penalty *= 0.5;
      if (DANGLING.test(f)) penalty *= 0.85;
      if ((s.text.match(/[\d|/\\#@*_=<>{}[\]]/g) || []).length > s.text.length * 0.25) penalty *= 0.5;
      const score = (0.27 * tfRaw[i] / tfTop + 0.18 * overlap + 0.3 * Math.min(1, pos) + 0.25 * rank[i]) * len * penalty;
      return {s, i, score, clean:len >= 0.75 && penalty >= 0.85};
    }).sort((a, b) => b.score - a.score);
    const want = n < 3 ? n : n <= 10 ? 3 : n <= 30 ? 4 : 5;
    const chosen = [];
    let chars = 0;
    // The lead (one of the first two sentences) usually says what the page is about: keep it when it reads well.
    const lead = scored.find(c => c.i <= 1 && c.clean && c.score >= scored[0].score * 0.6);
    if (lead) { chosen.push(lead); chars += lead.s.text.length; }
    for (const c of scored) {
      if (c === lead) continue;
      if (chosen.length >= want) break;
      if (chosen.length >= 3 && chars + c.s.text.length > 1100) continue;
      const similar = chosen.some(o => { let common = 0; for (const st of c.s.stems) if (o.s.stems.has(st)) common++; return common / (c.s.stems.size + o.s.stems.size - common || 1) > 0.45; });
      if (similar || c.score <= 0) continue;
      chosen.push(c); chars += c.s.text.length;
    }
    return chosen.sort((a, b) => a.i - b.i).map(c => c.s.text);
  }

  const CONNECTOR = new Set(["de", "do", "da", "dos", "das", "of"]);
  function keyPhrases(list, {surface, weightOf, spread, titleStems, headStems, isContent, stemOf, words, lang}) {
    const display = s => {
      const forms = [...(surface.get(s) || new Map())].sort((a, b) => b[1] - a[1]);
      const lower = forms.find(([w]) => w === w.toLowerCase());
      return lower && lower[1] * 2 >= forms[0][1] ? lower[0] : forms[0]?.[0] || s;
    };
    const boost = s => 1 + (titleStems.has(s) ? 1 : 0) + (headStems.has(s) ? 0.4 : 0);
    const scored = [];
    for (const [s, n] of weightOf) {
      if (s.length < 3 && !/\d/.test(s)) continue;
      // Conjugated Portuguese verbs ("subiram", "afirmou") make poor key terms.
      if (lang === "pt") {
        let verb = 0, all = 0;
        for (const [w, c] of surface.get(s) || []) { all += c; if (w.length > 4 && /(?:ram|avam|iam|ou|iu|ava|aria|ando|endo|indo)$/i.test(w)) verb += c; }
        if (verb * 2 > all) continue;
      }
      scored.push({key:[s], n, score:n * boost(s) * (1 + 0.3 * Math.log(1 + (spread.get(s) || 1)))});
    }
    scored.sort((a, b) => b.score - a.score);
    scored.length = Math.min(scored.length, 40);
    for (const c of scored) c.text = display(c.key[0]);
    // Two-word phrases ("taxa de juros", "service worker"), counted inside sentences only.
    const pairs = new Map();
    for (const sent of list) {
      const t = sent.toks;
      for (let i = 0; i < t.length - 1; i++) {
        if (!isContent(t[i]) || GENERIC.has(t[i].f) || /^\d/.test(t[i].f)) continue;
        let j = i + 1, mid = "";
        if (CONNECTOR.has(t[j].f) && j + 1 < t.length) { mid = t[j].w; j++; }
        const b = t[j];
        if (!isContent(b) || GENERIC.has(b.f) || /^\d/.test(b.f)) continue;
        const gap = sent.text.slice(t[i].i + t[i].w.length, b.i);
        if (!/^[\s-]*(?:\S+\s+)?$/.test(gap) || /[,.;:()!?]/.test(gap)) continue;
        const key = stemOf(t[i].f) + " " + stemOf(b.f);
        let p = pairs.get(key);
        if (!p) pairs.set(key, p = {key:[stemOf(t[i].f), stemOf(b.f)], n:0, forms:new Map()});
        p.n++;
        const form = t[i].w + (mid ? " " + mid : "") + " " + b.w;
        p.forms.set(form, (p.forms.get(form) || 0) + 1);
      }
    }
    const minPair = words > 1500 ? 3 : 2;
    for (const p of pairs.values()) {
      if (p.n < minPair || p.key[0] === p.key[1]) continue;
      const forms = [...p.forms].sort((a, b) => b[1] - a[1]);
      const lower = forms.find(([w]) => w === w.toLowerCase());
      const text = lower && lower[1] * 2 >= forms[0][1] ? lower[0] : forms[0][0];
      scored.push({key:p.key, text, n:p.n, score:p.n * 2.2 * (boost(p.key[0]) + boost(p.key[1])) / 2});
    }
    scored.sort((a, b) => b.score - a.score);
    const chosen = [];
    for (const c of scored) {
      if (chosen.length >= 8) break;
      if (c.key.length === 1) {
        if (chosen.some(o => o.key.length === 2 && o.key.includes(c.key[0]) && c.n < o.n * 2)) continue;
      } else {
        // Overlapping pairs are pieces of one longer name ("Vídeo Husky", "Husky Alpha"): keep the first only.
        if (chosen.some(o => o.key.length === 2 && (o.key.includes(c.key[0]) || o.key.includes(c.key[1])))) continue;
        for (let k = chosen.length - 1; k >= 0; k--) {
          const o = chosen[k];
          if (o.key.length === 1 && c.key.includes(o.key[0]) && o.n < c.n * 2) chosen.splice(k, 1);
        }
      }
      if (chosen.some(o => fold(o.text) === fold(c.text))) continue;
      chosen.push(c);
    }
    return chosen.map(c => c.text);
  }

  // ---------- Facts: dates, deadlines, money, percentages, phones, e-mails, addresses ----------
  const MONTHS = {janeiro:1, fevereiro:2, marco:3, abril:4, maio:5, junho:6, julho:7, agosto:8, setembro:9, outubro:10, novembro:11,
    dezembro:12, jan:1, fev:2, mar:3, abr:4, mai:5, jun:6, jul:7, ago:8, set:9, out:10, nov:11, dez:12, january:1, february:2,
    march:3, april:4, may:5, june:6, july:7, august:8, september:9, october:10, november:11, december:12, feb:2, apr:4, aug:8,
    sep:9, sept:9, oct:10, dec:12};
  const PT_MONTH = "janeiro|fevereiro|março|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez";
  const EN_MONTH = "January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec";
  const NB = "(?<![\\p{L}\\p{N}])", NA = "(?![\\p{L}\\p{N}])";
  const DEADLINE = /(?:até|ate|prazo(?:\s+\S+){0,2}|vence[m]?(?:\s+em)?|vencimento(?:\s+em)?|encerra[m]?(?:\s+em)?|termina[m]?(?:\s+em)?|limite|inscrições|inscricoes|deadline|until|till|by|due(?:\s+on)?|expires?(?:\s+on)?|ends?(?:\s+on)?|closes?(?:\s+on)?|no later than|antes de|before)\s*(?:o\s+dia|no\s+dia|dia|on|the|a)?\s*$/i;
  const DDD = new Set("11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 51 53 54 55 61 62 63 64 65 66 67 68 69 71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99".split(" "));
  const RELATIVE = {hoje:0, today:0, amanha:1, tomorrow:1, ontem:-1, yesterday:-1, "depois de amanha":2, anteontem:-2};
  const MULT = {mil:1e3, k:1e3, thousand:1e3, mi:1e6, milhao:1e6, milhoes:1e6, million:1e6, m:1e6, mn:1e6, bi:1e9, bilhao:1e9,
    bilhoes:1e9, billion:1e9, b:1e9, bn:1e9, tri:1e12, trilhao:1e12, trilhoes:1e12, trillion:1e12};
  const CURRENCY = {"r$":"BRL", "brl":"BRL", reais:"BRL", real:"BRL", "us$":"USD", "u$":"USD", "$":"USD", usd:"USD", dolares:"USD",
    dolar:"USD", dollars:"USD", dollar:"USD", "€":"EUR", eur:"EUR", euros:"EUR", euro:"EUR", "£":"GBP", gbp:"GBP", libras:"GBP"};

  function amount(text) {
    const m = /\d[\d.,\s]*/.exec(text);
    if (!m) return 0;
    let s = m[0].replace(/\s/g, "").replace(/[.,]+$/, "");
    const dot = s.lastIndexOf("."), comma = s.lastIndexOf(",");
    if (dot >= 0 && comma >= 0) s = dot > comma ? s.replace(/,/g, "") : s.replace(/\./g, "").replace(",", ".");
    else if (comma >= 0) s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(/,(?=[^,]*$)/, ".").replace(/,/g, "");
    else if (dot >= 0) s = /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, "") : s.replace(/\.(?=[^.]*\.)/g, "");
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  }
  const iso = (y, m, d) => {
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : "";
  };
  const fullYear = y => y < 100 ? 2000 + y : y;

  function context(text, start, end) {
    let a = start, b = end;
    const stop = i => text[i] === "\n" || (/[.!?]/.test(text[i]) && (i + 1 >= text.length || /\s/.test(text[i + 1])));
    while (a > 0 && start - a < 90 && !stop(a - 1)) a--;
    while (b < text.length && b - end < 90 && !stop(b)) b++;
    if (b < text.length && /[.!?]/.test(text[b])) b++;
    let s = text.slice(a, b).replace(/\s+/g, " ").trim();
    if (a > 0 && !/[.!?\n]/.test(text[a - 1])) s = "…" + s;
    if (b < text.length && !/[.!?\n]/.test(text[b - 1])) s += "…";
    return s;
  }

  // text: the page's main text. lang: "pt" | "en" | "other". anchor: the page's publish time (ms) for "today"/"tomorrow".
  // recent: true when the page is fresh news, false when it is old, null when unknown.
  // "today" on an old page is not today, so lone relative words then count only as deadlines.
  function facts(text, {lang = "pt", anchor = Date.now(), recent = true, limit = {date:8, money:6, percent:6, phone:4, email:4, address:3, cep:3}} = {}) {
    text = String(text || "").slice(0, 60000);
    const used = [], found = [];
    const free = (a, b) => !used.some(([x, y]) => a < y && b > x);
    const add = (kind, start, end, extra = {}) => {
      if (!free(start, end)) return false;
      used.push([start, end]);
      found.push({kind, text:text.slice(start, end).replace(/\s+/g, " ").trim(), at:start, context:context(text, start, end), ...extra});
      return true;
    };
    const each = (source, flags, fn) => { for (const m of text.matchAll(new RegExp(source, flags))) fn(m); };

    // E-mails and phones first: they contain digits that look like other things.
    each("[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}", "g", m => {
      if (/\.(?:png|jpe?g|gif|webp|svg|avif)$/i.test(m[0])) return;
      add("email", m.index, m.index + m[0].length, {value:m[0].toLowerCase()});
    });
    const phone = (m, digits) => {
      const d = digits.replace(/\D/g, "");
      const local = d.startsWith("55") && d.length >= 12 ? d.slice(2) : d;
      if (/^0[3-9]00/.test(local)) return add("phone", m.index, m.index + m[0].length, {value:d});
      if (/^[34]00\d\d{4}$/.test(local)) return add("phone", m.index, m.index + m[0].length, {value:d});
      const ddd = local.slice(0, 2), rest = local.slice(2);
      if (!DDD.has(ddd)) return false;
      if (!(rest.length === 9 && rest[0] === "9") && !(rest.length === 8 && /[2-5]/.test(rest[0]))) return false;
      return add("phone", m.index, m.index + m[0].length, {value:d});
    };
    each(NB + "(?:\\+\\s?55\\s?)?\\(\\s?\\d{2}\\s?\\)\\s?9?\\s?\\d{4}[\\s.-]?\\d{4}" + NA, "gu", m => phone(m, m[0]));
    each(NB + "\\+\\s?55\\s?\\d{2}\\s?9?\\s?\\d{4}[\\s.-]?\\d{4}" + NA, "gu", m => phone(m, m[0]));
    each(NB + "\\d{2}\\s9?\\s?\\d{4}-\\d{4}" + NA, "gu", m => phone(m, m[0]));
    each(NB + "0[3-9]00[\\s.-]?\\d{3}[\\s.-]?\\d{4}" + NA, "gu", m => phone(m, m[0]));
    each(NB + "[34]00\\d[\\s.-]\\d{4}" + NA, "gu", m => phone(m, m[0]));

    // Money: symbol or code before ("R$ 1.299,90", "US$ 5 bilhões") or a currency word after ("15,90 €", "100 reais").
    const num = "\\d{1,3}(?:[.,\\s]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?";
    const mult = "mil|milhão|milhões|milhao|milhoes|bilhão|bilhões|bilhao|bilhoes|trilhão|trilhões|trilhao|trilhoes|mi|bi|tri|thousand|million|billion|trillion|bn|mn|[kMB]";
    each("(R\\$|US\\$|U\\$|€|£|(?<![\\p{L}\\p{N}])(?:USD|BRL|EUR|GBP)|(?<![\\p{L}])\\$)\\s?(" + num + ")(?:\\s?(" + mult + ")" + NA + ")?", "gu", m => {
      const value = amount(m[2]) * (MULT[fold(m[3] || "")] || MULT[(m[3] || "").toLowerCase()] || 1);
      if (value > 0) add("money", m.index, m.index + m[0].length, {value, currency:CURRENCY[fold(m[1])] || "USD"});
    });
    each(NB + "(" + num + ")\\s?(?:(" + mult + ")\\s+(?:de\\s+)?)?(€|reais|real|dólares|dolares|dólar|dolar|euros?|dollars?|libras)" + NA, "giu", m => {
      const value = amount(m[1]) * (MULT[fold(m[2] || "")] || 1);
      if (value > 0) add("money", m.index, m.index + m[0].length, {value, currency:CURRENCY[fold(m[3])] || "USD"});
    });
    each("(?<![\\p{L}\\p{N}.,])([+\\-−]?\\d+(?:[.,]\\d+)?)\\s?(%|por\\s+cento|percent|pontos percentuais)" + "(?![\\p{L}])", "giu", m => {
      add("percent", m.index, m.index + m[0].length, {value:Number(m[1].replace("−", "-").replace(",", "."))});
    });

    // Dates.
    const now = new Date(anchor);
    const date = (m, y, mo, d, extra = {}) => {
      const year = y ? fullYear(Number(y)) : now.getFullYear();
      const v = iso(year, mo, Number(d));
      if (!v) return;
      const before = text.slice(Math.max(0, m.index - 40), m.index);
      add("date", m.index, m.index + m[0].length, {value:v, year:!!y, deadline:DEADLINE.test(before), ...extra});
    };
    each(NB + "(\\d{4})-(\\d{2})-(\\d{2})" + NA, "gu", m => date(m, m[1], Number(m[2]), m[3]));
    each("(?<![\\d/.\\-])(\\d{1,2})([/.])(\\d{1,2})\\2(\\d{4}|\\d{2})(?![\\d/\\-]|[.,]\\d)", "g", m => {
      if (m[2] === "." && m[4].length !== 4) return;
      // Day first, except English pages with slashes (month/day/year).
      let d = Number(m[1]), mo = Number(m[3]);
      if (lang === "en" && m[2] === "/") [d, mo] = [mo, d];
      if (mo > 12 && d <= 12) [d, mo] = [mo, d];
      if (mo >= 1 && mo <= 12) date(m, m[4], mo, d);
    });
    each("(?<=(?<![\\p{L}])(?:dia|até|ate|a partir de|desde|prazo|vence|from|until|data)\\s{1,3})(\\d{1,2})/(\\d{1,2})(?![\\d/])", "giu", m => {
      let d = Number(m[1]), mo = Number(m[2]);
      if (lang === "en") [d, mo] = [mo, d];
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) date(m, "", mo, d);
    });
    each(NB + "(\\d{1,2})(?:º|°|o)?\\s+de\\s+(" + PT_MONTH + ")\\.?(?:\\s+de\\s+(\\d{4}))?" + NA, "giu", m => date(m, m[3], MONTHS[fold(m[2])], m[1]));
    each(NB + "(\\d{1,2})[/\\-](" + PT_MONTH + "|" + EN_MONTH.toLowerCase() + ")[/\\-]?(\\d{4}|\\d{2})?" + NA, "giu", m => date(m, m[3], MONTHS[fold(m[2])], m[1]));
    each(NB + "(" + EN_MONTH + ")\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?![\\p{L}\\p{N}]|[.,]\\d)", "gu", m => date(m, m[3], MONTHS[fold(m[1])], m[2]));
    each(NB + "(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(" + EN_MONTH + ")\\.?(?:,?\\s+(\\d{4}))?" + NA, "gu", m => date(m, m[3], MONTHS[fold(m[2])], m[1]));
    each(NB + "(depois de amanhã|depois de amanha|anteontem|amanhã|amanha|hoje|ontem|today|tomorrow|yesterday)" + NA, "giu", m => {
      const shift = RELATIVE[fold(m[1])];
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + shift);
      const before = text.slice(Math.max(0, m.index - 40), m.index), deadline = DEADLINE.test(before);
      if (recent !== true && !deadline) return;
      add("date", m.index, m.index + m[0].length, {value:iso(day.getFullYear(), day.getMonth() + 1, day.getDate()), relative:true, deadline});
    });
    each(NB + "(?:(?:nesta|na próxima|na proxima|próxima|proxima)\\s+(?:segunda|terça|terca|quarta|quinta|sexta)(?:-feira)?(?:\\s*\\(\\d{1,2}\\))?|(?:na|no)\\s+(?:segunda|terça|terca|quarta|quinta|sexta)-feira(?:\\s*\\(\\d{1,2}\\))?|(?:neste|nesse|no próximo|no proximo|próximo|proximo)\\s+(?:sábado|sabado|domingo)(?:\\s*\\(\\d{1,2}\\))?|semana que vem|(?:na\\s+)?próxima semana|(?:na\\s+)?proxima semana|(?:no\\s+)?próximo mês|(?:no\\s+)?proximo mes|daqui a \\d+ (?:dias|semanas|meses)|em \\d+ dias|next (?:week|month|year|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)|this (?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)|in \\d+ (?:days|weeks|months)|within \\d+ days)" + NA, "giu", m => {
      const before = text.slice(Math.max(0, m.index - 40), m.index), deadline = DEADLINE.test(before);
      if (recent === false && !deadline && !/\(\d/.test(m[0])) return;
      add("date", m.index, m.index + m[0].length, {value:"", relative:true, deadline});
    });

    // CEP (needs the word "CEP") and street addresses ("Av. Paulista, 1578").
    each("CEP:?\\s*(\\d{5}-?\\d{3})" + NA, "gu", m => add("cep", m.index, m.index + m[0].length, {value:m[1]}));
    each(NB + "(?:Rua|R\\.|Avenida|Av\\.|Alameda|Al\\.|Travessa|Tv\\.|Praça|Pça\\.|Rodovia|Rod\\.|Estrada|Largo)\\s+(?:d[aeo]s?\\s+)?\\p{Lu}[\\p{L}'.]*(?:\\s+(?:d[aeo]s?|e|\\p{Lu}[\\p{L}'.]*)){0,5},?\\s*(?:nº|n\\.?º?|número|numero)?\\s*\\d{1,5}" + NA, "gu", m => {
      add("address", m.index, m.index + m[0].length, {value:m[0]});
    });

    const order = {date:0, money:1, percent:2, phone:3, email:4, address:5, cep:6};
    const today = new Date().toISOString().slice(0, 10);
    const out = [];
    for (const kind of Object.keys(order)) {
      let list = found.filter(f => f.kind === kind);
      if (kind === "date") list.sort((a, b) => (b.deadline - a.deadline) || ((b.value >= today) - (a.value >= today)) || a.at - b.at);
      const seen = new Set();
      list = list.filter(f => { const k = fold(f.text); if (seen.has(k)) return false; seen.add(k); return true; });
      out.push(...list.slice(0, limit[kind] ?? 5));
    }
    return out.map(({at, ...f}) => f);
  }

  // ---------- Search: queries, BM25, highlights ----------
  // Small two-way table of common words (Portuguese and English) that mean the same thing.
  const SYNONYMS = [["tutorial", "tutoriais", "guia", "guide"], ["preco", "price", "valor", "custo", "cost"], ["receita", "recipe"],
    ["noticia", "news"], ["video", "videos"], ["curso", "course"], ["aula", "lesson", "class"], ["emprego", "vaga", "job"],
    ["celular", "smartphone", "phone"], ["computador", "computer", "pc"], ["jogo", "game"], ["filme", "movie", "film"],
    ["livro", "book"], ["musica", "music", "song"], ["viagem", "travel", "trip"], ["voo", "flight"], ["dica", "tip"],
    ["erro", "error", "bug"], ["documentacao", "documentation", "docs"], ["exemplo", "example"], ["comparacao", "comparison"],
    ["analise", "review", "avaliacao"], ["seguranca", "security"], ["carro", "car"], ["casa", "house", "home"],
    ["saude", "health"], ["dinheiro", "money"], ["inflacao", "inflation"], ["eleicao", "election"]];
  const SYN = new Map();
  for (const group of SYNONYMS) for (const w of group) SYN.set(w, group.filter(o => o !== w));
  const variantsOf = f => new Set(parts(f).flatMap(p => [p, ptStemCached(p), enStemCached(p)]));

  // Returns [{word, terms: Map(term -> weight), prefix}] for each meaningful query word.
  function parseQuery(q) {
    const raw = String(q || "");
    let toks = tokens(raw).filter(t => hasLetter(t.f) || t.f.length >= 2);
    const meaningful = toks.filter(t => !isStop(t.f, t.w) && !QUERY_STOP.has(t.f));
    if (meaningful.length) toks = meaningful;
    else toks = toks.filter(t => t.f.length > 2);
    const open = /[\p{L}\p{N}]$/u.test(raw);
    return toks.slice(0, 8).map((t, k) => {
      const terms = new Map();
      for (const v of variantsOf(t.f)) terms.set(v, 1);
      for (const s of SYN.get(t.f) || SYN.get(ptStem(t.f)) || []) for (const v of variantsOf(s)) if (!terms.has(v)) terms.set(v, 0.8);
      const last = k === toks.length - 1;
      return {word:t.f, terms, prefix:last && open && t.f.length >= 2 ? t.f : ""};
    });
  }

  // BM25 over per-page weighted term counts. lookups[g]: [{d:{id:tf}, w}] for query word g.
  function rank(groups, lookups, {n, avgdl, lens}) {
    const k1 = 1.2, b = 0.75, total = new Map(), hits = new Map();
    groups.forEach((g, gi) => {
      const best = new Map();
      for (const {d, w} of lookups[gi] || []) {
        const ids = Object.keys(d), df = ids.length;
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
        for (const id of ids) {
          const tf = d[id], dl = lens[id] || avgdl;
          const s = w * idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * dl / (avgdl || 1)));
          if (s > (best.get(id) || 0)) best.set(id, s);
        }
      }
      for (const [id, s] of best) { total.set(id, (total.get(id) || 0) + s); hits.set(id, (hits.get(id) || 0) + 1); }
    });
    return [...total].map(([id, s]) => ({id:Number(id), score:s * Math.pow(hits.get(id) / groups.length, 1.5), hits:hits.get(id)}))
      .sort((a, b) => b.score - a.score);
  }

  // Word ranges of text that match the query, for <mark>.
  function marks(text, groups) {
    const out = [], matched = new Set();
    for (const t of tokens(text)) {
      const vs = variantsOf(t.f);
      groups.forEach((g, gi) => {
        const hit = [...vs].some(v => g.terms.has(v)) || (g.prefix && t.f.startsWith(g.prefix));
        if (!hit) return;
        matched.add(gi);
        if (!out.length || out[out.length - 1][1] !== t.i + t.w.length) out.push([t.i, t.i + t.w.length]);
      });
    }
    return {ranges:out, hits:matched.size};
  }
  function bestSentence(list, groups) {
    let best = null;
    for (const text of list) {
      if (!text) continue;
      const m = marks(text, groups);
      if (!best || m.hits > best.hits) best = {text, ranges:m.ranges, hits:m.hits};
    }
    return best || {text:"", ranges:[], hits:0};
  }

  // Weighted term counts for one remembered page: title x4, key terms x3, headings and summary x1.5, body x1.
  function pageIndex({title = "", keyTerms = [], outline = [], summary = [], bodyTerms = [], lang = "en"}) {
    // No prototype: page words like "constructor" or "toString" must not hit Object.prototype.
    const index = Object.create(null);
    const addText = (text, w) => {
      for (const t of tokens(text)) {
        if (isStop(t.f, t.w) || (!hasLetter(t.f) && t.f.length < 2)) continue;
        for (const p of parts(t.f)) { const s = stem(p, lang); if (s.length > 1 && s.length <= 40) index[s] = (index[s] || 0) + w; }
      }
    };
    addText(title, 4);
    keyTerms.forEach(t => addText(t, 3));
    outline.forEach(t => addText(t, 1.5));
    summary.forEach(t => addText(t, 1.5));
    for (const [s, n] of bodyTerms) if (typeof s === "string" && s.length > 1 && s.length <= 40) index[s] = (index[s] || 0) + Math.min(Number(n) || 0, 30);
    let dl = 0;
    for (const k of Object.keys(index)) { index[k] = Math.round(index[k] * 10) / 10; dl += index[k]; }
    return {index, dl};
  }

  globalThis.GistText = Object.freeze({fold, tokens, sentences, language, enStem, ptStem, stem, analyze, facts, parseQuery, rank,
    marks, bestSentence, pageIndex, amount});
})();
