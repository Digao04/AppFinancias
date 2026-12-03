const APPS_SCRIPT_URL =
  "https://script.google.com/macros/s/AKfycbyKwZMl3x-jHXBGarH9SdZefAe6veIUYub_l7IIi9HTHbpTR1m149kDx5MiK4Yos4teRQ/exec";

let state = {
  movimentacoes: [],
  emprestimos: [],
  fixos: [],
};

const brl = (v) =>
  Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Escapa texto vindo da planilha antes de colocar em innerHTML
// (evita que "<", "&" etc. numa descrição quebrem o layout).
const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));

// Data de hoje no fuso do aparelho. toISOString() usa UTC e, no Brasil,
// depois das 21h já devolveria o dia seguinte.
function hojeISO() {
  const d = new Date();
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  const dia = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mes}-${dia}`;
}

function paraDataISO(raw) {
  if (!raw) return hojeISO();
  const str = String(raw).trim();
  if (str.includes("T")) return str.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(str)) {
    const [d, m, a] = str.split("/");
    return `${a}-${m}-${d}`;
  }
  return hojeISO();
}

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  setTimeout(() => el.classList.add("hidden"), 3000);
}

function getField(obj, ...names) {
  const entries = Object.entries(obj || {});
  for (const name of names) {
    const found = entries.find(([k]) => k.trim().toLowerCase() === name.toLowerCase());
    if (found) return found[1];
  }
  return "";
}

function formatarData(raw) {
  if (!raw) return "-";
  const str = String(raw);
  if (str.includes("T")) return str.slice(0, 10).split("-").reverse().join("/");
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str.split("-").reverse().join("/");
  return str;
}

function marcarSaidaPadrao() {
  const radioSaida = document.querySelector('input[name="tipo"][value="Saída"]');
  if (radioSaida) radioSaida.checked = true;
}

async function postAppsScript(payload) {
  const res = await fetch(APPS_SCRIPT_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload),
    redirect: "follow",
  });
  return await res.json();
}

async function carregarDados() {
  const statusEl = document.getElementById("status-api");
  try {
    const [resMov, resEmp, resFix] = await Promise.all([
      fetch(`${APPS_SCRIPT_URL}?rota=movimentacoes`, { redirect: "follow" }),
      fetch(`${APPS_SCRIPT_URL}?rota=emprestimos`, { redirect: "follow" }),
      fetch(`${APPS_SCRIPT_URL}?rota=fixos`, { redirect: "follow" }),
    ]);

    const jsonMov = await resMov.json();
    const jsonEmp = await resEmp.json();
    const jsonFix = await resFix.json();

    state.movimentacoes = Array.isArray(jsonMov.dados) ? jsonMov.dados : [];
    state.emprestimos = Array.isArray(jsonEmp.dados) ? jsonEmp.dados : [];
    state.fixos = Array.isArray(jsonFix.dados) ? jsonFix.dados : [];

    statusEl.textContent = "Online • Sheets";
    statusEl.classList.add("online");
    renderHistorico();
    renderFixos();
  } catch (err) {
    statusEl.textContent = "Offline";
    statusEl.classList.remove("online");
    showToast("Erro ao conectar com o Google Apps Script.");
  }
}

function atualizarSaldosNaTela(entradas, saidas) {
  const saldo = entradas - saidas;
  const classe = saldo >= 0 ? "positive" : "negative";

  document.getElementById("total-entradas").textContent = brl(entradas);
  document.getElementById("total-saidas").textContent = brl(saidas);

  const saldoHistEl = document.getElementById("saldo-liquido");
  saldoHistEl.textContent = brl(saldo);
  saldoHistEl.className = classe;

  const saldoMovEl = document.getElementById("saldo-liquido-mov");
  if (saldoMovEl) {
    saldoMovEl.textContent = brl(saldo);
    saldoMovEl.className = `balance-value ${classe}`;
  }
}

function renderHistorico() {
  const filtro = document.getElementById("filtro-historico").value;
  const listaEl = document.getElementById("lista-historico");

  let entradas = 0;
  let saidas = 0;

  const itensMov = state.movimentacoes.map((m, idx) => {
    const tipo = String(getField(m, "Tipo")).trim();
    const valor = Number(getField(m, "Valor") || 0);
    const desc = getField(m, "Descricao", "Descrição") || "Sem descrição";
    const data = getField(m, "Data");
    const id = String(getField(m, "ID") || "");
    const linha = Number(getField(m, "Linha", "_linha")) || idx + 2;

    if (tipo.toLowerCase() === "entrada") entradas += valor;
    else saidas += valor;

    return {
      categoria: "movimentacoes",
      movIndex: idx,
      linha,
      id,
      editavel: true,
      titulo: desc,
      subtitulo: `${tipo} • ${formatarData(data)}`,
      valorTexto: `${tipo.toLowerCase() === "entrada" ? "+" : "-"} ${brl(valor)}`,
      classe: tipo.toLowerCase() === "entrada" ? "positive" : "negative",
    };
  });

  const num = (v) => {
    if (typeof v === "number") return v;
    // aceita "1.234,56" e "1234.56"
    const s = String(v ?? "").trim();
    if (!s) return 0;
    const n = s.includes(",") ? Number(s.replace(/\./g, "").replace(",", ".")) : Number(s);
    return isFinite(n) ? n : 0;
  };

  const itensEmp = state.emprestimos.map((e) => {
    const req = num(getField(e, "Valor_Requerido", "Valor Requerido", "Valor"));
    const pct = num(getField(e, "Juros_Percentual", "Juros Percentual", "Juros (%)", "Juros_%", "Juros"));
    const banco = num(getField(e, "Juros_Banco", "Juros Banco", "Juros_Banco_Valor", "Juros Banco (R$)"));
    const jurosValor = req * (pct / 100);
    const totalPlanilha = num(getField(e, "Total_Calculado", "Total Calculado", "Total"));
    const total = totalPlanilha || req + jurosValor + banco;
    const notas = String(getField(e, "Notas", "Descricao", "Descrição") || "").trim() || "Empréstimo registrado";
    const data = getField(e, "Data");

    return {
      categoria: "emprestimos",
      editavel: false,
      titulo: `Empréstimo: ${notas}`,
      subtitulo: `Empréstimo • ${formatarData(data)}`,
      valorTexto: brl(total),
      classe: "warning",
      detalhes: [
        ["Valor requerido", brl(req)],
        [`Juros (${pct.toLocaleString("pt-BR")}%)`, brl(jurosValor)],
        ["Juros do banco", brl(banco)],
        ["Valor final", brl(total)],
      ],
    };
  });

  atualizarSaldosNaTela(entradas, saidas);

  let combinados = [];
  if (filtro === "todos") combinados = [...itensMov, ...itensEmp];
  else if (filtro === "movimentacoes") combinados = itensMov;
  else combinados = itensEmp;

  combinados.reverse();

  if (combinados.length === 0) {
    listaEl.innerHTML = `<div class="card item-sub">Nenhum registro encontrado ainda.</div>`;
    return;
  }

  listaEl.innerHTML = combinados
    .map(
      (item) => `
      <div class="item-card">
        <div>
          <div class="item-title">${esc(item.titulo)}</div>
          <div class="item-sub">${esc(item.subtitulo)}</div>
          ${
            item.detalhes
              ? `<dl class="item-detalhes">${item.detalhes
                  .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`)
                  .join("")}</dl>`
              : ""
          }
        </div>
        <div class="fixo-right">
          <div class="item-value ${item.classe}">${item.valorTexto}</div>
          ${
            item.editavel
              ? `<div class="fixo-actions">
                  <button type="button" class="btn-mini" data-edit-mov="${item.movIndex}" data-linha="${item.linha}">Editar</button>
                </div>`
              : ""
          }
        </div>
      </div>`
    )
    .join("");
}

function abrirModalEditarMov(movIndex, linha) {
  const m = state.movimentacoes[movIndex];
  if (!m) return;

  const tipoRaw = String(getField(m, "Tipo") || "Saída").trim();
  const tipoNormalizado =
    tipoRaw.toLowerCase() === "entrada" ? "Entrada" : "Saída";

  document.getElementById("edit-linha").value = linha;
  document.getElementById("edit-id").value = String(getField(m, "ID") || "");
  document.getElementById("edit-valor").value = Number(getField(m, "Valor") || 0);
  document.getElementById("edit-data").value = paraDataISO(getField(m, "Data"));
  document.getElementById("edit-descricao").value =
    getField(m, "Descricao", "Descrição") || "";

  const radio = document.querySelector(
    `input[name="edit-tipo"][value="${tipoNormalizado}"]`
  );
  if (radio) radio.checked = true;

  document.getElementById("modal-editar").classList.remove("hidden");
}

function renderFixos() {
  const listaEl = document.getElementById("lista-fixos");
  const totalEl = document.getElementById("total-fixos");

  let somaTotal = 0;

  if (state.fixos.length === 0) {
    totalEl.textContent = brl(0);
    listaEl.innerHTML = `<div class="item-sub">Nenhum gasto fixo cadastrado ainda.</div>`;
    return;
  }

  listaEl.innerHTML = state.fixos
    .map((f) => {
      const id = String(getField(f, "ID"));
      const nome = String(getField(f, "Nome") || "Sem nome");
      const valor = Number(getField(f, "Valor") || 0);
      const categoria = String(getField(f, "Categoria") || "Assinatura / Fixo");

      somaTotal += valor;

      return `
      <div class="item-card fixo-item">
        <div>
          <div class="item-title">${esc(nome)}</div>
          <div class="item-sub">${esc(categoria)}</div>
        </div>
        <div class="fixo-right">
          <div class="item-value warning">${brl(valor)}</div>
          <div class="fixo-actions">
            <button type="button" class="btn-mini" data-action="editar" data-id="${esc(id)}">Editar</button>
            <button type="button" class="btn-mini danger" data-action="excluir" data-id="${esc(id)}">Excluir</button>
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

  document.getElementById("fixo-id").value = String(getField(item, "ID"));
  document.getElementById("fixo-nome").value = String(getField(item, "Nome") || "");
  document.getElementById("fixo-valor").value = Number(getField(item, "Valor") || 0);
  document.getElementById("fixo-categoria").value = String(
    getField(item, "Categoria") || "Assinatura / Streaming"
  );

  document.getElementById("btn-salvar-fixo").textContent = "Salvar Alteração";
  document.getElementById("btn-cancelar-fixo").classList.remove("hidden");
  document.getElementById("card-gastos-fixos").scrollIntoView({ behavior: "smooth" });
}

function resetarFormFixo() {
  document.getElementById("form-fixo").reset();
  document.getElementById("fixo-id").value = "";
  document.getElementById("btn-salvar-fixo").textContent = "+ Adicionar Gasto Fixo";
  document.getElementById("btn-cancelar-fixo").classList.add("hidden");
}

function atualizarPreviewEmprestimo() {
  const val = Number(document.getElementById("emp-valor").value || 0);
  const pct = Number(document.getElementById("emp-juros-pct").value || 0);
  const banco = Number(document.getElementById("emp-juros-banco").value || 0);
  const total = val + val * (pct / 100) + banco;
  document.getElementById("emp-preview-total").textContent = brl(total);
}

function trocarAba(targetId) {
  document.querySelectorAll(".tab-content").forEach((sec) => {
    sec.classList.toggle("active", sec.id === targetId);
  });
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.target === targetId);
  });
}

document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("mov-data").value = hojeISO();
  document.getElementById("emp-data").value = hojeISO();
  marcarSaidaPadrao();

  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => trocarAba(btn.dataset.target));
  });

  document.getElementById("filtro-historico").addEventListener("change", renderHistorico);
  document.getElementById("btn-atualizar").addEventListener("click", carregarDados);
  document.getElementById("btn-cancelar-fixo").addEventListener("click", resetarFormFixo);

  ["emp-valor", "emp-juros-pct", "emp-juros-banco"].forEach((id) => {
    document.getElementById(id).addEventListener("input", atualizarPreviewEmprestimo);
  });

  // Abrir modal de edição a partir do Histórico
  document.getElementById("lista-historico").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-edit-mov]");
    if (!btn) return;
    abrirModalEditarMov(Number(btn.dataset.editMov), Number(btn.dataset.linha));
  });

  document.getElementById("btn-fechar-editar")?.addEventListener("click", () => {
    document.getElementById("modal-editar").classList.add("hidden");
  });

  document.getElementById("form-editar")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      acao: "editar_movimentacao",
      linha: Number(document.getElementById("edit-linha").value),
      id: document.getElementById("edit-id").value.trim(),
      tipo: document.querySelector('input[name="edit-tipo"]:checked').value,
      valor: Number(document.getElementById("edit-valor").value),
      data: document.getElementById("edit-data").value,
      descricao: document.getElementById("edit-descricao").value.trim(),
    };

    try {
      const data = await postAppsScript(payload);
      if (data.status === "ok") {
        document.getElementById("modal-editar").classList.add("hidden");
        showToast("Movimentação atualizada!");
        await carregarDados();
      } else {
        showToast(data.mensagem || "Erro ao atualizar movimentação.");
      }
    } catch {
      showToast("Falha ao comunicar com o Google Apps Script.");
    }
  });

  // Easter Egg DOOM
  // Roda o js-dos direto na página (sem iframe do dos.zone, que costuma ser bloqueado).
  const JSDOS_JS = "https://v8.js-dos.com/latest/js-dos.js";
  const JSDOS_CSS = "https://v8.js-dos.com/latest/js-dos.css";
  const DOOM_BUNDLE = "https://cdn.dos.zone/custom/dos/doom.jsdos";
  const DOOM_FALLBACK_URL = "https://dos.zone/player/?bundleUrl=" + DOOM_BUNDLE;
  let doomPlayer = null;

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

  function fecharDoom() {
    document.getElementById("doom-modal")?.classList.add("hidden");
    try {
      if (doomPlayer && typeof doomPlayer.stop === "function") doomPlayer.stop();
    } catch {}
    doomPlayer = null;
    const box = document.getElementById("doom-container");
    if (box) box.innerHTML = "";
  }

  document.getElementById("btn-doom")?.addEventListener("click", async () => {
    const modal = document.getElementById("doom-modal");
    const box = document.getElementById("doom-container");
    const msg = document.getElementById("doom-msg");
    modal.classList.remove("hidden");
    if (doomPlayer) return; // já está rodando

    msg.textContent = "Carregando DOOM...";
    msg.classList.remove("hidden");
    try {
      await carregarJsDos();
      box.innerHTML = "";
      doomPlayer = window.Dos(box, { url: DOOM_BUNDLE });
      msg.classList.add("hidden");
    } catch (err) {
      msg.innerHTML =
        `Não consegui carregar o DOOM aqui dentro.<br>` +
        `<a href="${DOOM_FALLBACK_URL}" target="_blank" rel="noopener">Abrir em outra aba</a>`;
    }
  });

  document.getElementById("btn-fechar-doom")?.addEventListener("click", fecharDoom);

  // Nova Movimentação
  document.getElementById("form-movimentacao").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      acao: "criar_movimentacao",
      tipo: document.querySelector('input[name="tipo"]:checked').value,
      valor: Number(document.getElementById("mov-valor").value),
      data: document.getElementById("mov-data").value,
      descricao: document.getElementById("mov-descricao").value.trim(),
    };

    try {
      const data = await postAppsScript(payload);
      if (data.status === "ok") {
        e.target.reset();
        document.getElementById("mov-data").value = hojeISO();
        marcarSaidaPadrao();
        showToast("Movimentação salva no Google Sheets!");
        await carregarDados();
      } else {
        showToast(data.mensagem || "Erro ao salvar movimentação.");
      }
    } catch {
      showToast("Falha ao comunicar com o Google Apps Script.");
    }
  });

  // Gastos Fixos
  document.getElementById("form-fixo").addEventListener("submit", async (e) => {
    e.preventDefault();
    const idEdicao = document.getElementById("fixo-id").value.trim();
    const payload = {
      acao: idEdicao ? "editar_fixo" : "criar_fixo",
      id: idEdicao,
      nome: document.getElementById("fixo-nome").value.trim(),
      valor: Number(document.getElementById("fixo-valor").value),
      categoria: document.getElementById("fixo-categoria").value,
    };

    try {
      const data = await postAppsScript(payload);
      if (data.status === "ok") {
        resetarFormFixo();
        showToast(idEdicao ? "Gasto fixo atualizado!" : "Gasto fixo adicionado!");
        await carregarDados();
      } else {
        showToast(data.mensagem || "Erro ao salvar gasto fixo.");
      }
    } catch {
      showToast("Falha ao comunicar com o Google Apps Script.");
    }
  });

  document.getElementById("lista-fixos").addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;

    const action = btn.dataset.action;
    const id = btn.dataset.id;

    if (action === "editar") {
      iniciarEdicaoFixo(id);
      return;
    }

    if (action === "excluir") {
      if (!confirm("Remover este gasto fixo mensal?")) return;
      try {
        const data = await postAppsScript({ acao: "excluir_fixo", id });
        if (data.status === "ok") {
          if (document.getElementById("fixo-id").value === id) resetarFormFixo();
          showToast("Gasto fixo excluído!");
          await carregarDados();
        } else {
          showToast(data.mensagem || "Erro ao excluir gasto fixo.");
        }
      } catch {
        showToast("Falha ao comunicar com o Google Apps Script.");
      }
    }
  });

  // Empréstimos
  document.getElementById("form-emprestimo").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      acao: "criar_emprestimo",
      valor_requerido: Number(document.getElementById("emp-valor").value),
      juros_percentual: Number(document.getElementById("emp-juros-pct").value),
      juros_banco_valor: Number(document.getElementById("emp-juros-banco").value || 0),
      data: document.getElementById("emp-data").value,
      notas: document.getElementById("emp-notas").value.trim(),
    };

    try {
      const data = await postAppsScript(payload);
      if (data.status === "ok") {
        e.target.reset();
        document.getElementById("emp-data").value = hojeISO();
        atualizarPreviewEmprestimo();
        showToast(`Empréstimo salvo! Total: ${brl(data.total_calculado)}`);
        await carregarDados();
        trocarAba("tab-history");
      } else {
        showToast(data.mensagem || "Erro ao salvar empréstimo.");
      }
    } catch {
      showToast("Falha ao comunicar com o Google Apps Script.");
    }
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  carregarDados();
});
