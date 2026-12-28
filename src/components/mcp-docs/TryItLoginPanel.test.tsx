import { render, screen, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TryItLoginPanel } from "./TryItLoginPanel";
import { TryItPanel } from "./TryItPanel";

afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

describe("MCP documentation authentication", () => {
  it("clears legacy test credentials without attempting password login", () => {
    sessionStorage.setItem("mcp-docs.test-token", "obsolete-test-value");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<TryItLoginPanel />);
    expect(sessionStorage.getItem("mcp-docs.test-token")).toBeNull();
    expect(container.querySelector('input[type="password"]')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("prepares arguments without accepting tokens or executing requests", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<TryItPanel toolName="get_board" inputSchema={{ properties: { board_id: { type: "string" } } }} endpointReal="https://example.invalid" endpointDisplay="MCP" showEndpoint={false} />);
    fireEvent.change(container.querySelector("input")!, { target: { value: "test-board" } });
    expect(container.querySelector('input[type="password"]')).toBeNull();
    expect(screen.queryByRole("button", { name: "Executar" })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
