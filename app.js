const APPS_SCRIPT_URL =
    "https://script.google.com/macros/s/AKfycbyKwZMl3x-jHXBGarH9SdZefAe6veIUYub_l7IIi9HTHbpTR1m149kDx5MiK4Yos4teRQ/exec";

let state = {
    movimentacoes: [],
    emprestimos: [],
};

const brl = (v) =>
    Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function hojeISO() {
    return new Date().toISOString().slice(0, 10);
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
        const [resMov, resEmp] = await Promise.all([
            fetch(`${APPS_SCRIPT_URL}?rota=movimentacoes`, { redirect: "follow" }),
            fetch(`${APPS_SCRIPT_URL}?rota=emprestimos`, { redirect: "follow" }),
        ]);

        const jsonMov = await resMov.json();
        const jsonEmp = await resEmp.json();

        state.movimentacoes = Array.isArray(jsonMov.dados) ? jsonMov.dados : [];
        state.emprestimos = Array.isArray(jsonEmp.dados) ? jsonEmp.dados : [];

        statusEl.textContent = "Online • Sheets";
        statusEl.classList.add("online");
        renderHistorico();
    } catch (err) {
        statusEl.textContent = "Offline";
        statusEl.classList.remove("online");
        showToast("Erro ao conectar com o Google Apps Script.");
    }
}

function renderHistorico() {
    const filtro = document.getElementById("filtro-historico").value;
    const listaEl = document.getElementById("lista-historico");

    let entradas = 0;
    let saidas = 0;

    const itensMov = state.movimentacoes.map((m) => {
        const tipo = String(getField(m, "Tipo")).trim();
        const valor = Number(getField(m, "Valor") || 0);
        const desc = getField(m, "Descricao", "Descrição") || "Sem descrição";
        const data = getField(m, "Data");

        if (tipo.toLowerCase() === "entrada") entradas += valor;
        else saidas += valor;

        return {
            categoria: "movimentacoes",
            dataRaw: String(data || ""),
            titulo: desc,
            subtitulo: `${tipo} • ${formatarData(data)}`,
            valorTexto: `${tipo.toLowerCase() === "entrada" ? "+" : "-"} ${brl(valor)}`,
            classe: tipo.toLowerCase() === "entrada" ? "positive" : "negative",
        };
    });

    const itensEmp = state.emprestimos.map((e) => {
        const req = Number(getField(e, "Valor_Requerido", "Valor Requerido") || 0);
        const total = Number(getField(e, "Total_Calculado", "Total Calculado") || req);
        const notas = getField(e, "Notas") || "Empréstimo registrado";
        const data = getField(e, "Data");

        return {
            categoria: "emprestimos",
            dataRaw: String(data || ""),
            titulo: `Empréstimo: ${notas}`,
            subtitulo: `Pedido ${brl(req)} • ${formatarData(data)}`,
            valorTexto: brl(total),
            classe: "warning",
        };
    });

    document.getElementById("total-entradas").textContent = brl(entradas);
    document.getElementById("total-saidas").textContent = brl(saidas);
    const saldo = entradas - saidas;
    const saldoEl = document.getElementById("saldo-liquido");
    saldoEl.textContent = brl(saldo);
    saldoEl.className = saldo >= 0 ? "positive" : "negative";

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
          <div class="item-title">${item.titulo}</div>
          <div class="item-sub">${item.subtitulo}</div>
        </div>
        <div class="item-value ${item.classe}">${item.valorTexto}</div>
      </div>`
        )
        .join("");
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

    document.querySelectorAll(".nav-btn").forEach((btn) => {
        btn.addEventListener("click", () => trocarAba(btn.dataset.target));
    });

    document.getElementById("filtro-historico").addEventListener("change", renderHistorico);
    document.getElementById("btn-atualizar").addEventListener("click", carregarDados);

    ["emp-valor", "emp-juros-pct", "emp-juros-banco"].forEach((id) => {
        document.getElementById(id).addEventListener("input", atualizarPreviewEmprestimo);
    });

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
                showToast("Movimentação salva no Google Sheets!");
                await carregarDados();
                trocarAba("tab-history");
            } else {
                showToast(data.mensagem || "Erro ao salvar movimentação.");
            }
        } catch {
            showToast("Falha ao comunicar com o Google Apps Script.");
        }
    });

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
        navigator.serviceWorker.register("sw.js").catch(() => { });
    }

    carregarDados();
});
