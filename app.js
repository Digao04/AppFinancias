// A URL do Apps Script e a senha NÃO ficam mais aqui no código (o repositório é público).
// Elas são digitadas na tela de login e, se você marcar "Salvar login", ficam guardadas só no aparelho.

// Versão deste app (aparece no rodapé) e a menor versão do Code.gs que ele aceita.
const VERSAO_APP = 12;
const VERSAO_SCRIPT_MINIMA = 5;

const CHAVE_LOGIN = "financas:login:v1";
const CHAVE_CACHE = "financas:dados:v2";
const CHAVE_FILA = "financas:fila:v1";
const URL_VALIDA = /^https:\/\/script\.google\.com\/(macros|a\/macros\/[^/]+)\/s\/[\w-]+\/exec$/;

// O service worker é registrado logo de cara, sem depender do resto do código.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  });
}

const state = {
  movimentacoes: [],
  emprestimos: [],
  fixos: [],
  versaoScript: 0,
  quando: null, // quando os dados foram atualizados pela última vez
  online: false,
};

let login = null; // { url, senha }
let filtroMes = null; // "2026-12" ou "todos"

/* =====================================================================
   Utilidades
   ===================================================================== */

const $ = (id) => document.getElementById(id);

const brl = (v) =>
  Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Escapa texto vindo da planilha antes de colocar em innerHTML.
const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));

// Aceita número, "1234.56" e "1.234,56".
function num(v) {
  if (typeof v === "number") return isFinite(v) ? v : 0;
  const s = String(v ?? "").trim();
  if (!s) return 0;
  const n = s.includes(",") ? Number(s.replace(/\./g, "").replace(",", ".")) : Number(s);
  return isFinite(n) ? n : 0;
}

function valorParaBool(v) {
  return v === true || ["true", "sim", "pago", "1", "x"].includes(String(v ?? "").trim().toLowerCase());
}

const calcularTotal = (req, pct, banco) =>
  Math.round((req + req * (pct / 100) + banco) * 100) / 100;

// Data de hoje no fuso do aparelho (toISOString usaria UTC e, depois das 21h, o dia seguinte).
function hojeISO() {
  const d = new Date();
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  const dia = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mes}-${dia}`;
}

// "2026-12-02T03:00:00.000Z", "2026-12-02" ou "02/12/2026" -> "2026-12-02"; desconhecido -> ""
function isoOuVazio(raw) {
  if (!raw) return "";
  const str = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const m = str.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : "";
}

const paraDataISO = (raw) => isoOuVazio(raw) || hojeISO();

function formatarData(raw) {
  const iso = isoOuVazio(raw);
  if (iso) return iso.split("-").reverse().join("/");
  return raw ? String(raw) : "-";
}

function formatarQuando(ts) {
  return new Date(ts).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function novoIdCliente() {
  const aleatorio =
    window.crypto && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, "")
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return "app-" + aleatorio.slice(0, 12);
}

function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => el.classList.add("hidden"), 4000);
}

function getField(obj, ...names) {
  const entries = Object.entries(obj || {});
  for (const name of names) {
    const found = entries.find(([k]) => k.trim().toLowerCase() === name.toLowerCase());
    if (found) return found[1];
  }
  return "";
}

function marcarSaidaPadrao() {
  const radioSaida = document.querySelector('input[name="tipo"][value="Saída"]');
  if (radioSaida) radioSaida.checked = true;
}

const abrirModal = (id) => $(id).classList.remove("hidden");
const fecharModal = (id) => $(id).classList.add("hidden");

// Armazenamento do aparelho (pode falhar em aba anônima; o app segue funcionando).
function lerJSON(storage, chave) {
  try {
    return JSON.parse(storage.getItem(chave));
  } catch {
    return null;
  }
}
function gravarJSON(storage, chave, valor) {
  try {
    storage.setItem(chave, JSON.stringify(valor));
  } catch {
    /* sem armazenamento */
  }
}
function apagar(storage, chave) {
  try {
    storage.removeItem(chave);
  } catch {
    /* nada */
  }
}

/* =====================================================================
   Login
   ===================================================================== */

function carregarLogin() {
  const l = lerJSON(localStorage, CHAVE_LOGIN) || lerJSON(sessionStorage, CHAVE_LOGIN);
  return l && l.url && l.senha ? l : null;
}

function guardarLogin(l, lembrar) {
  // "Salvar login" = fica no aparelho; sem marcar = só até fechar o app
  gravarJSON(lembrar ? localStorage : sessionStorage, CHAVE_LOGIN, l);
  apagar(lembrar ? sessionStorage : localStorage, CHAVE_LOGIN);
}

function mostrarLogin(mensagem) {
  $("login-url").value = (login && login.url) || $("login-url").value || "";
  $("login-senha").value = "";
  const erro = $("login-erro");
  erro.textContent = mensagem || "";
  erro.classList.toggle("hidden", !mensagem);
  abrirModal("tela-login");
}

// Chamado quando o Google responde "senha incorreta" no meio do uso (ex.: a senha mudou).
function exigirLogin(mensagem) {
  apagar(localStorage, CHAVE_LOGIN);
  apagar(sessionStorage, CHAVE_LOGIN);
  mostrarLogin(mensagem || "Sua senha não é mais aceita. Entre de novo.");
  login = login ? { url: login.url, senha: "" } : null;
  state.online = false;
  atualizarStatus();
}

function sair() {
  const pendentes = lerFila().length;
  if (pendentes && !confirm(`Há ${pendentes} lançamento(s) feito(s) sem internet que ainda não foram enviados. Sair vai descartá-los. Sair mesmo assim?`)) {
    return;
  }
  [CHAVE_LOGIN, CHAVE_CACHE, CHAVE_FILA].forEach((k) => {
    apagar(localStorage, k);
    apagar(sessionStorage, k);
  });
  login = null;
  Object.assign(state, { movimentacoes: [], emprestimos: [], fixos: [], versaoScript: 0, quando: null, online: false });
  renderTudo();
  atualizarStatus();
  $("login-url").value = "";
  mostrarLogin();
}

async function entrar(e) {
  e.preventDefault();
  const url = $("login-url").value.trim().split("?")[0];
  const senha = $("login-senha").value;
  const lembrar = $("login-lembrar").checked;
  const erro = (msg) => {
    $("login-erro").textContent = msg;
    $("login-erro").classList.remove("hidden");
  };

  if (!URL_VALIDA.test(url)) {
    erro("Essa não parece a URL da implantação. Ela começa com https://script.google.com/ e termina em /exec.");
    return;
  }

  await comBotaoOcupado(e.target.querySelector('button[type="submit"]'), "Conferindo...", async () => {
    let json;
    try {
      const res = await fetch(`${url}?rota=ping&senha=${encodeURIComponent(senha)}`, { redirect: "follow" });
      json = await res.json();
    } catch {
      erro("Não consegui falar com essa URL. Confira se copiou a URL inteira e se a implantação está com acesso para \"Qualquer pessoa\".");
      return;
    }
    if (json.status === "ok") {
      login = { url, senha };
      guardarLogin(login, lembrar);
      fecharModal("tela-login");
      $("login-senha").value = "";
      await carregarDados();
    } else if (json.codigo === "senha") {
      erro("Senha incorreta.");
    } else if (json.codigo === "sem_senha") {
      erro("A senha ainda não foi definida no Code.gs. Troque a SENHA no começo do arquivo e publique uma nova versão.");
    } else {
      erro("O Code.gs dessa planilha está desatualizado. Cole o Code.gs novo e publique uma nova versão da implantação.");
    }
  });
}

/* =====================================================================
   Comunicação com o Apps Script
   ===================================================================== */

class ErroRede extends Error {}
class ErroSenha extends Error {}

async function chamar(metodo, payloadOuRota) {
  if (!login || !login.senha) throw new ErroSenha("sem login");
  let json;
  try {
    const res =
      metodo === "GET"
        ? await fetch(`${login.url}?rota=${payloadOuRota}&senha=${encodeURIComponent(login.senha)}`, { redirect: "follow" })
        : await fetch(login.url, {
            method: "POST",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({ ...payloadOuRota, senha: login.senha }),
            redirect: "follow",
          });
    json = await res.json();
  } catch {
    if (state.online) {
      state.online = false;
      atualizarStatus();
    }
    throw new ErroRede("sem conexão");
  }
  if (json && (json.codigo === "senha" || json.codigo === "sem_senha")) {
    exigirLogin(json.codigo === "senha" ? "Senha incorreta. Entre de novo." : json.mensagem);
    throw new ErroSenha(json.mensagem);
  }
  return json;
}

// Envia uma ação. Com { fila: true }, um lançamento NOVO feito sem internet fica guardado no
// aparelho e é enviado depois. Devolve { ok, data } ou { ok: false, naFila }.
async function enviar(payload, msgErro, opcoes = {}) {
  if (opcoes.fila && lerFila().length) {
    // Ainda há lançamentos esperando: entra no fim da fila para manter a ordem
    adicionarFila(payload);
    enviarFila();
    return { ok: false, naFila: true };
  }
  try {
    const data = await chamar("POST", payload);
    if (data && data.status === "ok") return { ok: true, data };
    showToast((data && data.mensagem) || msgErro);
  } catch (err) {
    if (err instanceof ErroSenha) return { ok: false };
    if (opcoes.fila) {
      adicionarFila(payload);
      return { ok: false, naFila: true };
    }
    showToast("Sem conexão com o Google. Tente de novo quando a internet voltar.");
  }
  return { ok: false };
}

// Desativa o botão enquanto salva (o Apps Script demora e um toque duplo criaria o registro 2x).
async function comBotaoOcupado(botao, texto, fn) {
  if (!botao || botao.disabled) return;
  const original = botao.textContent;
  botao.disabled = true;
  botao.textContent = texto;
  try {
    return await fn();
  } finally {
    botao.disabled = false;
    if (botao.textContent === texto) botao.textContent = original;
  }
}

/* =====================================================================
   Fila de lançamentos feitos sem internet
   ===================================================================== */

const lerFila = () => lerJSON(localStorage, CHAVE_FILA) || [];
const gravarFila = (fila) => gravarJSON(localStorage, CHAVE_FILA, fila);

function adicionarFila(payload) {
  const fila = lerFila();
  fila.push({ payload, criadoEm: Date.now() });
  gravarFila(fila);
  atualizarStatus();
  renderTudo();
}

// Lançamentos ainda não enviados de um tipo (ex.: "criar_movimentacao")
const pendentes = (acao) => lerFila().map((i) => i.payload).filter((p) => p.acao === acao);

let enviandoFila = false;
async function enviarFila() {
  if (enviandoFila || !login || !login.senha) return;
  let fila = lerFila();
  if (!fila.length) return;

  enviandoFila = true;
  let enviados = 0;
  try {
    while (fila.length) {
      let data;
      try {
        data = await chamar("POST", fila[0].payload);
      } catch {
        break; // sem internet ou senha: tenta de novo mais tarde
      }
      if (data && data.status === "ok") enviados++;
      else showToast(`Um lançamento feito sem internet foi recusado: ${(data && data.mensagem) || "erro"}`);
      fila = lerFila();
      fila.shift();
      gravarFila(fila);
    }
  } finally {
    enviandoFila = false;
  }

  if (enviados) {
    showToast(`${enviados} lançamento(s) feito(s) sem internet foram enviados!`);
    await carregarDados();
  } else {
    atualizarStatus();
  }
}

/* =====================================================================
   Carregar dados (com cópia no aparelho para uso offline)
   ===================================================================== */

const ROTAS = ["movimentacoes", "emprestimos", "fixos"];

async function buscarRota(rota) {
  const json = await chamar("GET", rota);
  if (json.status !== "ok" || !Array.isArray(json.dados)) {
    throw new Error(json.mensagem || "Resposta inválida");
  }
  return json;
}

function salvarCache() {
  gravarJSON(localStorage, CHAVE_CACHE, {
    url: login && login.url,
    quando: state.quando,
    versaoScript: state.versaoScript,
    movimentacoes: state.movimentacoes,
    emprestimos: state.emprestimos,
    fixos: state.fixos,
  });
}

function lerCache() {
  const c = lerJSON(localStorage, CHAVE_CACHE);
  // Só usa a cópia se ela for da mesma planilha que está logada
  return c && Array.isArray(c.movimentacoes) && login && c.url === login.url ? c : null;
}

function atualizarStatus() {
  const el = $("status-api");
  const fila = lerFila().length;
  const extra = fila ? ` • ${fila} aguardando envio` : "";
  if (!login || !login.senha) {
    el.textContent = "Desconectado";
    el.classList.remove("online");
  } else if (state.online) {
    el.textContent = "Online • Sheets" + extra;
    el.classList.add("online");
  } else {
    el.textContent = (state.quando ? `Offline • dados de ${formatarQuando(state.quando)}` : "Offline") + extra;
    el.classList.remove("online");
  }
}

async function carregarDados(rotas = ROTAS) {
  if (!login || !login.senha) return;
  try {
    const jsons = await Promise.all(rotas.map(buscarRota));
    rotas.forEach((rota, i) => {
      state[rota] = jsons[i].dados;
    });
    state.versaoScript = jsons[jsons.length - 1].versao || 0;
    state.quando = Date.now();
    state.online = true;
    salvarCache();
  } catch (err) {
    if (err instanceof ErroSenha) return;
    state.online = false;
    const temDados = state.quando || state.movimentacoes.length;
    const cache = !temDados && lerCache();
    if (cache) {
      ROTAS.forEach((rota) => (state[rota] = cache[rota] || []));
      state.versaoScript = cache.versaoScript || 0;
      state.quando = cache.quando;
      showToast("Sem conexão. Mostrando os últimos dados salvos.");
    } else {
      showToast(temDados ? "Sem conexão com o Google Sheets." : "Erro ao conectar com o Google Apps Script.");
    }
  }
  atualizarStatus();
  renderTudo();
  if (state.online && lerFila().length) enviarFila();
}

/* =====================================================================
   Histórico (movimentações) com filtro por mês
   ===================================================================== */

const mesAtual = () => hojeISO().slice(0, 7);

function nomeMes(chave) {
  const [a, m] = chave.split("-").map(Number);
  const nome = new Date(a, m - 1, 1).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  return nome.charAt(0).toUpperCase() + nome.slice(1);
}

// Movimentações da planilha + as feitas sem internet que ainda não foram enviadas
function todasMovimentacoes() {
  const ids = new Set(state.movimentacoes.map((m) => String(getField(m, "ID"))));
  const daPlanilha = state.movimentacoes.map((m, idx) => ({ m, idx, pendente: false }));
  const daFila = pendentes("criar_movimentacao")
    .filter((p) => !ids.has(p.id_cliente))
    .map((p) => ({
      m: { ID: p.id_cliente, Data: p.data, Tipo: p.tipo, Valor: p.valor, Descricao: p.descricao },
      idx: -1,
      pendente: true,
    }));
  return [...daPlanilha, ...daFila];
}

function montarFiltroMes(itens) {
  const meses = new Set([mesAtual()]);
  itens.forEach(({ m }) => {
    const chave = isoOuVazio(getField(m, "Data")).slice(0, 7);
    if (chave) meses.add(chave);
  });
  if (filtroMes && filtroMes !== "todos") meses.add(filtroMes);
  const lista = [...meses].sort().reverse(); // mais recente primeiro

  const sel = $("filtro-mes");
  sel.innerHTML =
    lista.map((k) => `<option value="${k}">${esc(nomeMes(k))}</option>`).join("") +
    `<option value="todos">Todos os meses</option>`;
  sel.value = filtroMes;

  const i = lista.indexOf(filtroMes);
  $("mes-anterior").disabled = filtroMes === "todos" || i === lista.length - 1;
  $("mes-proximo").disabled = filtroMes === "todos" || i <= 0;
  return lista;
}

function mudarMes(passo) {
  const lista = [...$("filtro-mes").options].map((o) => o.value).filter((v) => v !== "todos");
  const i = lista.indexOf(filtroMes);
  const novo = lista[i + passo]; // +1 = mais antigo, -1 = mais novo
  if (novo) {
    filtroMes = novo;
    renderHistorico();
  }
}

function renderHistorico() {
  if (!filtroMes) filtroMes = mesAtual();
  const itens = todasMovimentacoes();

  // Saldo geral (todas as datas) para o banner da aba Movimentar
  let saldoGeral = 0;
  itens.forEach(({ m }) => {
    const v = num(getField(m, "Valor"));
    saldoGeral += String(getField(m, "Tipo")).trim().toLowerCase() === "entrada" ? v : -v;
  });
  const banner = $("saldo-liquido-mov");
  banner.textContent = brl(saldoGeral);
  banner.className = `balance-value ${saldoGeral >= 0 ? "positive" : "negative"}`;

  montarFiltroMes(itens);
  const doMes =
    filtroMes === "todos"
      ? itens
      : itens.filter(({ m }) => isoOuVazio(getField(m, "Data")).slice(0, 7) === filtroMes);

  // Totais do mês escolhido
  let entradas = 0;
  let saidas = 0;
  const cards = doMes.map(({ m, idx, pendente }) => {
    const tipo = String(getField(m, "Tipo")).trim();
    const entrada = tipo.toLowerCase() === "entrada";
    const valor = num(getField(m, "Valor"));
    if (entrada) entradas += valor;
    else saidas += valor;
    return {
      idx,
      pendente,
      data: isoOuVazio(getField(m, "Data")),
      linha: Number(getField(m, "Linha", "_linha")) || idx + 2,
      titulo: getField(m, "Descricao", "Descrição") || "Sem descrição",
      subtitulo: `${tipo} • ${formatarData(getField(m, "Data"))}`,
      valorTexto: `${entrada ? "+" : "-"} ${brl(valor)}`,
      classe: entrada ? "positive" : "negative",
    };
  });

  const saldo = entradas - saidas;
  $("total-entradas").textContent = brl(entradas);
  $("total-saidas").textContent = brl(saidas);
  $("saldo-liquido").textContent = brl(saldo);
  $("saldo-liquido").className = saldo >= 0 ? "positive" : "negative";

  const listaEl = $("lista-historico");
  if (cards.length === 0) {
    const quando = filtroMes === "todos" ? "" : ` em ${nomeMes(filtroMes).toLowerCase()}`;
    listaEl.innerHTML = `<div class="card item-sub">Nenhuma movimentação${esc(quando)}.</div>`;
    return;
  }

  // Mais recentes primeiro (pela data; empate = ordem da planilha)
  cards.reverse().sort((a, b) => (b.data || "").localeCompare(a.data || ""));

  listaEl.innerHTML = cards
    .map(
      (item) => `
      <div class="item-card ${item.pendente ? "pendente-envio" : ""}">
        <div>
          <div class="item-title">${esc(item.titulo)}</div>
          <div class="item-sub">${esc(item.subtitulo)}</div>
          ${item.pendente ? `<span class="tag-pendente">⏳ aguardando envio</span>` : ""}
        </div>
        <div class="fixo-right">
          <div class="item-value ${item.classe}">${esc(item.valorTexto)}</div>
          <div class="fixo-actions">
            <button type="button" class="btn-mini" data-edit-mov="${item.idx}" data-linha="${item.linha}" ${item.pendente ? "disabled" : ""}>Editar</button>
          </div>
        </div>
      </div>`
    )
    .join("");
}

function abrirModalEditarMov(movIndex, linha) {
  const m = state.movimentacoes[movIndex];
  if (!m) return;

  const tipoRaw = String(getField(m, "Tipo") || "Saída").trim();
  const tipoNormalizado = tipoRaw.toLowerCase() === "entrada" ? "Entrada" : "Saída";

  $("edit-linha").value = linha;
  $("edit-id").value = String(getField(m, "ID") || "");
  $("edit-valor").value = num(getField(m, "Valor"));
  $("edit-data").value = paraDataISO(getField(m, "Data"));
  $("edit-descricao").value = getField(m, "Descricao", "Descrição") || "";

  const radio = document.querySelector(`input[name="edit-tipo"][value="${tipoNormalizado}"]`);
  if (radio) radio.checked = true;

  abrirModal("modal-editar");
}

/* =====================================================================
   Gastos fixos
   ===================================================================== */

function renderFixos() {
  const listaEl = $("lista-fixos");
  const totalEl = $("total-fixos");

  const ids = new Set(state.fixos.map((f) => String(getField(f, "ID"))));
  const itens = [
    ...state.fixos.map((f) => ({ f, pendente: false })),
    ...pendentes("criar_fixo")
      .filter((p) => !ids.has(p.id_cliente))
      .map((p) => ({ f: { ID: p.id_cliente, Nome: p.nome, Valor: p.valor, Categoria: p.categoria }, pendente: true })),
  ];

  if (itens.length === 0) {
    totalEl.textContent = brl(0);
    listaEl.innerHTML = `<div class="item-sub">Nenhum gasto fixo cadastrado ainda.</div>`;
    return;
  }

  let somaTotal = 0;
  listaEl.innerHTML = itens
    .map(({ f, pendente }) => {
      const id = String(getField(f, "ID"));
      const nome = String(getField(f, "Nome") || "Sem nome");
      const valor = num(getField(f, "Valor"));
      const categoria = String(getField(f, "Categoria") || "Assinatura / Fixo");
      const sem = pendente ? "disabled" : "";

      somaTotal += valor;

      return `
      <div class="item-card fixo-item ${pendente ? "pendente-envio" : ""}">
        <div>
          <div class="item-title">${esc(nome)}</div>
          <div class="item-sub">${esc(categoria)}</div>
          ${pendente ? `<span class="tag-pendente">⏳ aguardando envio</span>` : ""}
        </div>
        <div class="fixo-right">
          <div class="item-value warning">${brl(valor)}</div>
          <div class="fixo-actions">
            <button type="button" class="btn-mini" data-action="editar" data-id="${esc(id)}" ${sem}>Editar</button>
            <button type="button" class="btn-mini danger" data-action="excluir" data-id="${esc(id)}" ${sem}>Excluir</button>
          </div>
        </div>
      </div>`;
    })
    .join("");

  totalEl.textContent = brl(somaTotal);
}

function iniciarEdicaoFixo(id) {
  const item = state.fixos.find((f) => String(getField(f, "ID")) === String(id));
  if (!item) return;

  $("fixo-id").value = String(getField(item, "ID"));
  $("fixo-nome").value = String(getField(item, "Nome") || "");
  $("fixo-valor").value = num(getField(item, "Valor"));
  $("fixo-categoria").value = String(getField(item, "Categoria") || "Assinatura / Streaming");

  $("btn-salvar-fixo").textContent = "Salvar Alteração";
  $("btn-cancelar-fixo").classList.remove("hidden");
  $("card-gastos-fixos").scrollIntoView({ behavior: "smooth" });
}

function resetarFormFixo() {
  $("form-fixo").reset();
  $("fixo-id").value = "";
  $("btn-salvar-fixo").textContent = "+ Adicionar Gasto Fixo";
  $("btn-cancelar-fixo").classList.add("hidden");
}

/* =====================================================================
   Empréstimos
   ===================================================================== */

function normalizarEmprestimo(e, pendente = false) {
  const req = num(getField(e, "Valor_Requerido", "Valor Requerido", "Valor"));
  const pct = num(getField(e, "Juros_Percentual", "Juros Percentual", "Juros (%)", "Juros_%", "Juros"));
  const banco = num(getField(e, "Juros_Banco", "Juros Banco", "Juros_Banco_Valor", "Juros Banco (R$)"));
  const total = num(getField(e, "Total_Calculado", "Total Calculado", "Total")) || calcularTotal(req, pct, banco);

  return {
    id: String(getField(e, "ID") || ""),
    req,
    pct,
    banco,
    jurosValor: Math.round(req * pct) / 100,
    total,
    notas: String(getField(e, "Notas", "Descricao", "Descrição") || "").trim(),
    data: getField(e, "Data"),
    pago: valorParaBool(getField(e, "Pago")),
    pendente,
  };
}

function renderEmprestimos() {
  const listaEl = $("lista-emprestimos");
  const ids = new Set(state.emprestimos.map((e) => String(getField(e, "ID"))));
  const itens = [
    ...state.emprestimos.map((e) => normalizarEmprestimo(e)),
    ...pendentes("criar_emprestimo")
      .filter((p) => !ids.has(p.id_cliente))
      .map((p) =>
        normalizarEmprestimo(
          {
            ID: p.id_cliente,
            Valor_Requerido: p.valor_requerido,
            Juros_Percentual: p.juros_percentual,
            Juros_Banco: p.juros_banco_valor,
            Data: p.data,
            Notas: p.notas,
          },
          true
        )
      ),
  ].filter((e) => e.req || e.total || e.notas); // ignora linhas vazias da planilha

  let pendente = 0;
  let recebido = 0;
  itens.forEach((e) => {
    if (e.pago) recebido += e.total;
    else pendente += e.total;
  });
  $("emp-total-pendente").textContent = brl(pendente);
  $("emp-total-pago").textContent = brl(recebido);

  // Aviso quando o Code.gs publicado no Google está desatualizado
  const avisoEl = $("aviso-script");
  const desatualizado = state.online && state.versaoScript < VERSAO_SCRIPT_MINIMA;
  avisoEl.classList.toggle("hidden", !desatualizado);
  if (desatualizado) {
    avisoEl.textContent =
      "O Code.gs publicado na sua planilha está desatualizado. " +
      "Cole o arquivo novo no Apps Script e publique uma NOVA VERSÃO da implantação.";
  }

  if (itens.length === 0) {
    listaEl.innerHTML = `<div class="item-sub">Nenhum empréstimo registrado ainda.</div>`;
    return;
  }

  listaEl.innerHTML = itens
    .reverse()
    .map((e) => {
      const detalhes = [
        ["Valor requerido", brl(e.req), ""],
        [`Juros (${e.pct.toLocaleString("pt-BR")}%)`, brl(e.jurosValor), ""],
        ["Juros do banco", brl(e.banco), ""],
        ["Valor final", brl(e.total), "final"],
      ]
        .map(([k, v, c]) => `<div class="${c}"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`)
        .join("");
      const sem = e.id && !e.pendente ? "" : "disabled";

      return `
      <div class="item-card emp-card ${e.pendente ? "pendente-envio" : ""}">
        <div class="emp-info">
          <div class="item-title">${esc(e.notas || "Sem descrição")}</div>
          <div class="item-sub">${esc(formatarData(e.data))}</div>
          ${e.pendente ? `<span class="tag-pendente">⏳ aguardando envio</span>` : ""}
          <dl class="item-detalhes">${detalhes}</dl>
          <div class="fixo-actions">
            <button type="button" class="btn-mini" data-emp="editar" data-id="${esc(e.id)}" ${sem}>Editar</button>
            <button type="button" class="btn-mini ${e.pago ? "ok" : ""}" data-emp="pago" data-id="${esc(e.id)}" ${sem}>${e.pago ? "Desfazer" : "Pago"}</button>
          </div>
        </div>
        <span class="emp-check ${e.pago ? "ok" : "pendente"}" role="img" aria-label="${e.pago ? "Pago" : "Pendente"}">${e.pago ? "✓" : ""}</span>
      </div>`;
    })
    .join("");
}

function atualizarPreviewEmprestimo(prefixo = "emp") {
  const val = Number($(`${prefixo}-valor`).value || 0);
  const pct = Number($(`${prefixo}-juros-pct`).value || 0);
  const banco = Number($(`${prefixo}-juros-banco`).value || 0);
  $(`${prefixo}-preview-total`).textContent = brl(calcularTotal(val, pct, banco));
}

function abrirModalEditarEmprestimo(id) {
  const item = state.emprestimos.find((e) => String(getField(e, "ID")) === String(id));
  if (!item) return;
  const e = normalizarEmprestimo(item);

  $("emp-edit-id").value = e.id;
  $("emp-edit-valor").value = e.req;
  $("emp-edit-juros-pct").value = e.pct;
  $("emp-edit-juros-banco").value = e.banco;
  $("emp-edit-data").value = paraDataISO(e.data);
  $("emp-edit-notas").value = e.notas;
  atualizarPreviewEmprestimo("emp-edit");

  abrirModal("modal-emprestimo");
}

// Marca/desmarca como pago. A caixinha muda na hora; se o Google recusar, volta ao que era.
// Ao marcar, o Code.gs lança uma Entrada com o valor final; ao desfazer, apaga essa Entrada.
const pagandoIds = new Set();
async function alternarPago(id) {
  if (!id || pagandoIds.has(id)) return;
  const item = state.emprestimos.find((e) => String(getField(e, "ID")) === id);
  if (!item) return;

  const anterior = valorParaBool(getField(item, "Pago"));
  const novo = !anterior;
  const total = normalizarEmprestimo(item).total;

  pagandoIds.add(id);
  item.Pago = novo;
  renderEmprestimos();

  const r = await enviar({ acao: "pagar_emprestimo", id, pago: novo, data: hojeISO() }, "Erro ao atualizar o empréstimo.");
  if (r.ok) {
    showToast(novo ? `Pago! Entrada de ${brl(total)} lançada no histórico.` : "Desfeito. A entrada foi removida do histórico.");
    await carregarDados(["movimentacoes", "emprestimos"]);
  } else {
    item.Pago = anterior;
    renderEmprestimos();
  }
  pagandoIds.delete(id);
}

/* =====================================================================
   Abas e tela geral
   ===================================================================== */

function trocarAba(targetId) {
  document.querySelectorAll(".tab-content").forEach((sec) => {
    sec.classList.toggle("active", sec.id === targetId);
  });
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.target === targetId);
  });
}

function renderVersao() {
  const planilha = state.versaoScript ? `v${state.versaoScript}` : "—";
  $("versao").textContent = `App v${VERSAO_APP} · Planilha ${planilha}`;
}

function renderTudo() {
  renderHistorico();
  renderFixos();
  renderEmprestimos();
  renderVersao();
}

/* =====================================================================
   DOOM (js-dos rodando dentro da página)
   ===================================================================== */

const JSDOS_JS = "https://v8.js-dos.com/latest/js-dos.js";
const JSDOS_CSS = "https://v8.js-dos.com/latest/js-dos.css";
const DOOM_BUNDLE = "https://cdn.dos.zone/custom/dos/doom.jsdos";
const DOOM_FALLBACK_URL = "https://dos.zone/player/?bundleUrl=" + DOOM_BUNDLE;

let doomPlayer = null;
let doomCarregando = false;
let doomFechando = Promise.resolve();

function carregarJsDos() {
  if (window.Dos) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (!document.querySelector("link[data-jsdos]")) {
      const css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = JSDOS_CSS;
      css.dataset.jsdos = "1";
      document.head.appendChild(css);
    }
    const s = document.createElement("script");
    s.src = JSDOS_JS;
    s.onload = () => (window.Dos ? resolve() : reject(new Error("js-dos sem Dos")));
    s.onerror = () => reject(new Error("Não carregou o js-dos"));
    document.head.appendChild(s);
  });
}

// Confere se o jogo está no ar. Só falha se não houver rede/CORS ou der 404.
async function verificarBundleDoom() {
  const res = await fetch(DOOM_BUNDLE, { method: "HEAD" });
  if (res.status === 404) throw new Error("Jogo não encontrado");
}

function fecharDoom() {
  fecharModal("doom-modal");
  const player = doomPlayer;
  doomPlayer = null;
  doomFechando = (async () => {
    try {
      if (player && typeof player.stop === "function") await player.stop();
    } catch {
      /* já estava parado */
    }
    $("doom-container").innerHTML = "";
  })();
  return doomFechando;
}

async function abrirDoom() {
  const msg = $("doom-msg");
  abrirModal("doom-modal");
  await doomFechando; // o js-dos pede para esperar o stop() antes de reusar o elemento
  if (doomPlayer || doomCarregando) return;

  doomCarregando = true;
  msg.textContent = "Carregando DOOM...";
  msg.classList.remove("hidden");
  try {
    await verificarBundleDoom();
    await carregarJsDos();
    if ($("doom-modal").classList.contains("hidden")) return; // fechou enquanto carregava
    const box = $("doom-container");
    box.innerHTML = "";
    doomPlayer = window.Dos(box, { url: DOOM_BUNDLE });
    msg.classList.add("hidden");
  } catch {
    msg.innerHTML =
      `Não consegui carregar o DOOM aqui dentro.<br>` +
      `<a href="${DOOM_FALLBACK_URL}" target="_blank" rel="noopener">Abrir em outra aba</a>`;
  } finally {
    doomCarregando = false;
  }
}

/* =====================================================================
   Ligações da tela
   ===================================================================== */

document.addEventListener("DOMContentLoaded", () => {
  apagar(localStorage, "financas:dados:v1"); // cópia da versão antiga (sem login)

  $("mov-data").value = hojeISO();
  $("emp-data").value = hojeISO();
  marcarSaidaPadrao();

  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => trocarAba(btn.dataset.target));
  });

  $("btn-atualizar").addEventListener("click", () => carregarDados());
  $("btn-cancelar-fixo").addEventListener("click", resetarFormFixo);
  window.addEventListener("online", () => carregarDados());

  // Login / sair
  $("form-login").addEventListener("submit", entrar);
  $("btn-sair").addEventListener("click", sair);

  // Filtro por mês
  $("filtro-mes").addEventListener("change", (e) => {
    filtroMes = e.target.value;
    renderHistorico();
  });
  $("mes-anterior").addEventListener("click", () => mudarMes(+1));
  $("mes-proximo").addEventListener("click", () => mudarMes(-1));

  ["emp-valor", "emp-juros-pct", "emp-juros-banco"].forEach((id) => {
    $(id).addEventListener("input", () => atualizarPreviewEmprestimo("emp"));
  });
  ["emp-edit-valor", "emp-edit-juros-pct", "emp-edit-juros-banco"].forEach((id) => {
    $(id).addEventListener("input", () => atualizarPreviewEmprestimo("emp-edit"));
  });

  // Modais de edição: fecham no ✕, tocando fora ou com Esc (o DOOM não, para não fechar sem querer)
  const modaisEdicao = ["modal-editar", "modal-emprestimo"];
  $("btn-fechar-editar").addEventListener("click", () => fecharModal("modal-editar"));
  $("btn-fechar-emprestimo").addEventListener("click", () => fecharModal("modal-emprestimo"));
  modaisEdicao.forEach((id) => {
    $(id).addEventListener("click", (e) => {
      if (e.target === $(id)) fecharModal(id);
    });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") modaisEdicao.forEach(fecharModal);
  });

  // DOOM
  $("btn-doom").addEventListener("click", abrirDoom);
  $("btn-fechar-doom").addEventListener("click", fecharDoom);

  // Histórico: abrir a edição de uma movimentação
  $("lista-historico").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-edit-mov]");
    if (!btn || btn.disabled) return;
    abrirModalEditarMov(Number(btn.dataset.editMov), Number(btn.dataset.linha));
  });

  // Editar movimentação (precisa de internet)
  $("form-editar").addEventListener("submit", async (e) => {
    e.preventDefault();
    const botao = e.target.querySelector('button[type="submit"]');
    await comBotaoOcupado(botao, "Salvando...", async () => {
      const r = await enviar(
        {
          acao: "editar_movimentacao",
          linha: Number($("edit-linha").value),
          id: $("edit-id").value.trim(),
          tipo: document.querySelector('input[name="edit-tipo"]:checked').value,
          valor: Number($("edit-valor").value),
          data: $("edit-data").value,
          descricao: $("edit-descricao").value.trim(),
        },
        "Erro ao atualizar movimentação."
      );
      if (r.ok) {
        fecharModal("modal-editar");
        showToast("Movimentação atualizada!");
        await carregarDados(["movimentacoes"]);
      }
    });
  });

  const avisoFila = "Sem internet: ficou salvo no aparelho e será enviado quando a conexão voltar.";

  // Nova movimentação (funciona sem internet)
  $("form-movimentacao").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    await comBotaoOcupado(form.querySelector('button[type="submit"]'), "Salvando...", async () => {
      const r = await enviar(
        {
          acao: "criar_movimentacao",
          id_cliente: novoIdCliente(),
          tipo: document.querySelector('input[name="tipo"]:checked').value,
          valor: Number($("mov-valor").value),
          data: $("mov-data").value,
          descricao: $("mov-descricao").value.trim(),
        },
        "Erro ao salvar movimentação.",
        { fila: true }
      );
      if (r.ok || r.naFila) {
        form.reset();
        $("mov-data").value = hojeISO();
        marcarSaidaPadrao();
        showToast(r.ok ? "Movimentação salva no Google Sheets!" : avisoFila);
        if (r.ok) await carregarDados(["movimentacoes"]);
      }
    });
  });

  // Gastos fixos (criar funciona sem internet; editar/excluir precisam de internet)
  $("form-fixo").addEventListener("submit", async (e) => {
    e.preventDefault();
    const idEdicao = $("fixo-id").value.trim();
    await comBotaoOcupado($("btn-salvar-fixo"), "Salvando...", async () => {
      const dados = {
        nome: $("fixo-nome").value.trim(),
        valor: Number($("fixo-valor").value),
        categoria: $("fixo-categoria").value,
      };
      const r = idEdicao
        ? await enviar({ acao: "editar_fixo", id: idEdicao, ...dados }, "Erro ao salvar gasto fixo.")
        : await enviar({ acao: "criar_fixo", id_cliente: novoIdCliente(), ...dados }, "Erro ao salvar gasto fixo.", { fila: true });
      if (r.ok || r.naFila) {
        resetarFormFixo();
        showToast(r.naFila ? avisoFila : idEdicao ? "Gasto fixo atualizado!" : "Gasto fixo adicionado!");
        if (r.ok) await carregarDados(["fixos"]);
      }
    });
  });

  $("lista-fixos").addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn || btn.disabled) return;

    const action = btn.dataset.action;
    const id = btn.dataset.id;

    if (action === "editar") {
      iniciarEdicaoFixo(id);
      return;
    }

    if (action === "excluir") {
      if (!confirm("Remover este gasto fixo mensal?")) return;
      await comBotaoOcupado(btn, "...", async () => {
        const r = await enviar({ acao: "excluir_fixo", id }, "Erro ao excluir gasto fixo.");
        if (r.ok) {
          if ($("fixo-id").value === id) resetarFormFixo();
          showToast("Gasto fixo excluído!");
          await carregarDados(["fixos"]);
        }
      });
    }
  });

  // Novo empréstimo (funciona sem internet)
  $("form-emprestimo").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    await comBotaoOcupado(form.querySelector('button[type="submit"]'), "Salvando...", async () => {
      const r = await enviar(
        {
          acao: "criar_emprestimo",
          id_cliente: novoIdCliente(),
          valor_requerido: Number($("emp-valor").value),
          juros_percentual: Number($("emp-juros-pct").value),
          juros_banco_valor: Number($("emp-juros-banco").value || 0),
          data: $("emp-data").value,
          notas: $("emp-notas").value.trim(),
        },
        "Erro ao salvar empréstimo.",
        { fila: true }
      );
      if (r.ok || r.naFila) {
        form.reset();
        $("emp-data").value = hojeISO();
        atualizarPreviewEmprestimo("emp");
        showToast(r.ok ? `Empréstimo salvo! Total: ${brl(r.data.total_calculado)}` : avisoFila);
        if (r.ok) await carregarDados(["emprestimos"]);
      }
    });
  });

  // Lista de empréstimos: Editar e Pago
  $("lista-emprestimos").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-emp]");
    if (!btn || btn.disabled) return;
    if (btn.dataset.emp === "editar") abrirModalEditarEmprestimo(btn.dataset.id);
    if (btn.dataset.emp === "pago") alternarPago(btn.dataset.id);
  });

  // Editar empréstimo (precisa de internet)
  $("form-editar-emprestimo").addEventListener("submit", async (e) => {
    e.preventDefault();
    const botao = e.target.querySelector('button[type="submit"]');
    await comBotaoOcupado(botao, "Salvando...", async () => {
      const r = await enviar(
        {
          acao: "editar_emprestimo",
          id: $("emp-edit-id").value.trim(),
          valor_requerido: Number($("emp-edit-valor").value),
          juros_percentual: Number($("emp-edit-juros-pct").value),
          juros_banco_valor: Number($("emp-edit-juros-banco").value || 0),
          data: $("emp-edit-data").value,
          notas: $("emp-edit-notas").value.trim(),
        },
        "Erro ao atualizar empréstimo."
      );
      if (r.ok) {
        fecharModal("modal-emprestimo");
        showToast("Empréstimo atualizado!");
        await carregarDados(["emprestimos", "movimentacoes"]);
      }
    });
  });

  // Início: com login salvo, abre direto; sem login, mostra a tela de entrar
  login = carregarLogin();
  renderTudo();
  atualizarStatus();
  if (login) carregarDados();
  else mostrarLogin();
});
