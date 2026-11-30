"use client";

import { useTransition } from "react";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { signOut } from "@/app/login/actions";
import { leerConfigPublica } from "@/lib/config-publica";

/** Cierre de sesion, al final de Configuracion. En modo local no hay sesion que cerrar. */
export function CerrarSesion() {
  const [pendiente, startTransition] = useTransition();
  if (leerConfigPublica().modoLocal) return null;

  return (
    <Card className="lg:col-span-2">
      <CardContent className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Salir del CRM en este dispositivo.</p>
        <Button
          variant="outline"
          disabled={pendiente}
          onClick={() => startTransition(() => signOut())}
          className="cursor-pointer text-destructive hover:text-destructive"
        >
          <LogOut className="h-4 w-4" />
          {pendiente ? "Cerrando sesion..." : "Cerrar sesion"}
        </Button>
      </CardContent>
    </Card>
  );
}
