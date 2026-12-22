/**
 * Elephant Studio (CAP-07): al publicar, un formulario con antirrobots activado en una empresa sin claves avisa
 * (el servidor rechazaría todos sus envíos). Solo avisa: quien publica decide.
 */
import { describe, expect, it } from "vitest";
import { createBlock, newFormField } from "../shared/pageBlocks";
import { prePublishIssues } from "../shared/studio/prePublish";

const AVISO = /antirrobots/;
const base = () => [newFormField("email"), newFormField("text")];
const form = (captcha: "on" | "off") => [createBlock("form", { fields: base(), captcha } as never)];
const avisos = (b: ReturnType<typeof form>, ready?: boolean) => prePublishIssues(b, undefined, ready).filter((i) => AVISO.test(i.message));

describe("aviso al publicar: antirrobots sin claves", () => {
  it("activado y sin claves: avisa, sin bloquear", () => {
    const r = avisos(form("on"), false);
    expect(r).toHaveLength(1);
    expect(r[0].blocking).toBeFalsy();
  });
  it("activado con claves: no avisa", () => {
    expect(avisos(form("on"), true)).toEqual([]);
  });
  it("todavía no se sabe (carga o falla la consulta): no avisa", () => {
    expect(avisos(form("on"), undefined)).toEqual([]);
  });
  it("desactivado: no avisa aunque no haya claves", () => {
    expect(avisos(form("off"), false)).toEqual([]);
  });
});
