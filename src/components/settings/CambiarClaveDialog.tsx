"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** Un administrador define una contraseña nueva para un miembro del equipo. */
export function CambiarClaveDialog({
  miembro,
  onClose,
}: {
  miembro: { id: string; nombre: string } | null;
  onClose: () => void;
}) {
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);

  const cerrar = () => {
    setPassword("");
    onClose();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!miembro) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/team/${miembro.id}/clave`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error ?? "No se pudo cambiar la contrasena");
        return;
      }
      toast.success(`Contrasena actualizada. Pasasela a ${miembro.nombre}.`);
      cerrar();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={Boolean(miembro)} onOpenChange={(v) => !v && cerrar()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Cambiar contrasena</DialogTitle>
          <DialogDescription>
            Nueva contrasena para {miembro?.nombre}. La anterior deja de funcionar.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="cc-pass">Contrasena nueva</Label>
            <Input
              id="cc-pass"
              type="text"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="min. 8 caracteres"
              autoComplete="new-password"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={cerrar} className="cursor-pointer">
              Cancelar
            </Button>
            <Button type="submit" disabled={saving || password.length < 8} className="cursor-pointer">
              {saving ? "Guardando..." : "Guardar"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
