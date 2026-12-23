import { describe, expect, it } from "vitest";
import { canManageBoardGithub, githubPendingLabel, issueToAction, webhookToAction } from "./githubIssueSync";

describe("acesso à conexão GitHub do quadro", () => {
  it("permite agentes do quadro", () => {
    expect(canManageBoardGithub("executor")).toBe(true);
  });
  it("preserva acesso de administradores do quadro e da equipe", () => {
    expect(canManageBoardGithub("admin")).toBe(true);
    expect(canManageBoardGithub(null, true)).toBe(true);
  });
  it("não libera solicitantes, não participantes ou outros papéis", () => {
    expect(canManageBoardGithub("requester")).toBe(false);
    expect(canManageBoardGithub(null)).toBe(false);
    expect(canManageBoardGithub(undefined)).toBe(false);
    expect(canManageBoardGithub("moderator")).toBe(false);
  });
});

const issue = (over: Record<string, unknown> = {}) => ({
  id: 9001,
  number: 128,
  title: "Corrigir login",
  body: "Passos para reproduzir",
  state: "open",
  html_url: "https://github.com/acme/app/issues/128",
  ...over,
});

describe("issue do GitHub → ação no SoMA", () => {
  it("issue aberta cria a demanda na etapa de entrada", () => {
    expect(webhookToAction("issues", { action: "opened", issue: issue() })).toEqual({
      issueId: 9001,
      number: 128,
      title: "Corrigir login",
      body: "Passos para reproduzir",
      htmlUrl: "https://github.com/acme/app/issues/128",
      state: "open",
    });
  });

  it("issue fechada entrega a demanda", () => {
    expect(webhookToAction("issues", { action: "closed", issue: issue({ state: "closed" }) })?.state).toBe("closed");
  });

  it("issue reaberta volta para a etapa de entrada", () => {
    expect(webhookToAction("issues", { action: "reopened", issue: issue() })?.state).toBe("open");
  });

  it("título editado acompanha, mantendo o estado da issue", () => {
    const open = webhookToAction("issues", { action: "edited", issue: issue({ title: "Novo título" }) });
    expect(open).toMatchObject({ title: "Novo título", state: "open" });
    const closed = webhookToAction("issues", { action: "edited", issue: issue({ state: "closed" }) });
    expect(closed?.state).toBe("closed");
  });

  it("issue apagada ou transferida manda a demanda para a Lixeira", () => {
    expect(webhookToAction("issues", { action: "deleted", issue: issue() })?.state).toBe("removed");
    expect(webhookToAction("issues", { action: "transferred", issue: issue() })?.state).toBe("removed");
  });

  it("pull request é ignorado", () => {
    expect(webhookToAction("issues", { action: "opened", issue: issue({ pull_request: { url: "x" } }) })).toBeNull();
    expect(issueToAction(issue({ pull_request: {} }))).toBeNull();
  });

  it("outros eventos e ações não fazem nada", () => {
    expect(webhookToAction("push", { action: "opened", issue: issue() })).toBeNull();
    expect(webhookToAction("issues", { action: "labeled", issue: issue() })).toBeNull();
    expect(webhookToAction("issues", { action: "opened" })).toBeNull();
    expect(webhookToAction("issues", null)).toBeNull();
  });

  it("o mesmo aviso repetido produz a mesma chave, sem duplicar", () => {
    const a = webhookToAction("issues", { action: "opened", issue: issue() });
    const b = webhookToAction("issues", { action: "opened", issue: issue() });
    expect(a?.issueId).toBe(b?.issueId);
  });

  it("issue listada na importação: aberta ou fechada", () => {
    expect(issueToAction(issue())?.state).toBe("open");
    expect(issueToAction(issue({ state: "closed" }))?.state).toBe("closed");
    expect(issueToAction({ number: 1 })).toBeNull();
  });

  it("pendências têm texto para a aba do quadro", () => {
    expect(githubPendingLabel("plan_limit")).toMatch(/limite mensal/);
    expect(githubPendingLabel("algo_novo")).toMatch(/sincronizar/);
    expect(githubPendingLabel(null)).toBe("");
  });
});
