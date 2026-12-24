import React from "react";
import { AlertTriangle, X } from "lucide-react";

interface ConfirmModalProps {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  confirmVariant?: "danger" | "amber" | "primary";
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  title,
  body,
  confirmLabel,
  confirmVariant = "danger",
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;
  const btnCls =
    confirmVariant === "danger" ? "btn btn-danger" : confirmVariant === "amber" ? "btn btn-amber" : "btn btn-primary";

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="confirm-modal-title">
      <div className="modal-panel">
        <div className="card-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <AlertTriangle size={17} color={confirmVariant === "danger" ? "#ef4444" : "#f59e0b"} />
            <h2 id="confirm-modal-title" style={{ margin: 0, fontSize: 14.5, fontWeight: 700 }}>
              {title}
            </h2>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ padding: "4px 6px" }}
            onClick={onCancel}
            aria-label="Close modal"
          >
            <X size={14} />
          </button>
        </div>
        <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: "#94a3b8" }}>{body}</p>
        <div className="grid-2">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={btnCls} onClick={onConfirm} id="modal-confirm-btn">
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
