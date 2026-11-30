import { expect, it } from "vitest";
import { correoDeUsuario, esCuentaSinCorreo, etiquetaDeAcceso, normalizarUsuario } from "@/lib/usuario";

it("normaliza nombres de usuario válidos y rechaza el resto", () => {
  expect(normalizarUsuario(" Astrid ")).toBe("astrid");
  expect(normalizarUsuario("dos.linces")).toBe("dos.linces");
  expect(normalizarUsuario("a")).toBeNull();
  expect(normalizarUsuario("con espacio")).toBeNull();
  expect(normalizarUsuario("x@y.cl")).toBeNull();
});

it("las cuentas sin correo usan el dominio reservado .invalid", () => {
  expect(correoDeUsuario("astrid")).toBe("astrid@usuarios.invalid");
  expect(esCuentaSinCorreo("doslinces@echenique.invalid")).toBe(true);
  expect(esCuentaSinCorreo("astrid@estudio.cl")).toBe(false);
  expect(etiquetaDeAcceso("astrid@usuarios.invalid")).toBe("Usuario: astrid");
  expect(etiquetaDeAcceso("astrid@estudio.cl")).toBe("astrid@estudio.cl");
});
