import { useState } from "react";
import { Send, X } from "lucide-react";
import type { ExecutionStatus, OpenAlgoStatus } from "../../shared/api";
import { OrderTicketPopout, PortfolioBooksPopout } from "./OpenAlgoPopouts";

type OrdersSectionTab = "place" | "pending" | "executed" | "positions" | "holdings" | "audit";

export function OrdersWorkspace({
  symbol,
  oaStatus,
  execStatus,
  onRefreshAll,
  prefill,
  onClose,
}: {
  symbol: string;
  oaStatus: OpenAlgoStatus | null;
  execStatus: ExecutionStatus | null;
  onRefreshAll: () => void;
  prefill?: { symbol: string; exchange: string; action: "BUY" | "SELL" } | null;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<OrdersSectionTab>("place");

  const tabs: Array<{ id: OrdersSectionTab; label: string }> = [
    { id: "place", label: "Place Order" },
    { id: "pending", label: "Pending Orders" },
    { id: "executed", label: "Executed & Trades" },
    { id: "positions", label: "Positions" },
    { id: "holdings", label: "Holdings" },
    { id: "audit", label: "Risk Audit" },
  ];

  const bookMap: Record<Exclude<OrdersSectionTab, "place">, "pending" | "executed" | "positionbook" | "holdings" | "audit"> = {
    pending: "pending",
    executed: "executed",
    positions: "positionbook",
    holdings: "holdings",
    audit: "audit",
  };

  return (
    <div
      className="panel"
      style={{
        padding: 14,
        borderColor: "#EA580C",
        display: "flex",
        flexDirection: "column",
        gap: 10,
        height: "100%",
        minHeight: 0,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Send size={15} color="#EA580C" />
          <strong style={{ fontSize: 14 }}>Orders, Pending, Executed, Positions &amp; Holdings</strong>
        </div>
        <button className="btn" style={{ padding: "3px 8px" }} onClick={onClose}>
          <X size={13} />
        </button>
      </div>

      {/* Sequence-wise Order Sub-Tabs */}
      <div style={{ display: "flex", gap: 5, flexWrap: "wrap", borderBottom: "1px solid #EFE3D4", paddingBottom: 8, flexShrink: 0 }}>
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              style={{
                padding: "5px 10px",
                borderRadius: 7,
                border: active ? "1px solid #EA580C" : "1px solid #EFE3D4",
                background: active ? "#EA580C" : "#FFFBF6",
                color: active ? "#FFFFFF" : "#111114",
                fontSize: 11.5,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
        {tab === "place" ? (
          <OrderTicketPopout
            symbol={symbol}
            oaStatus={oaStatus}
            execStatus={execStatus}
            onRefreshExec={onRefreshAll}
            prefill={prefill}
            onOrderDone={() => {
              onRefreshAll();
            }}
            onClose={onClose}
            embedded
          />
        ) : (
          <PortfolioBooksPopout
            oaStatus={oaStatus}
            forcedTab={bookMap[tab]}
            onClose={onClose}
            embedded
          />
        )}
      </div>
    </div>
  );
}
