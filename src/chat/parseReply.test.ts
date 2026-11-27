import { describe, it, expect } from "vitest";
import { parseReply } from "./parseReply";

describe("parseReply", () => {
  it("renvoie parse_error pour un texte sans JSON", () => {
    expect(parseReply("Je ne peux rien faire de plus.")).toEqual({
      ok: false,
      error: "parse_error",
    });
  });

  it("extrait l'objet JSON placé au milieu d'une phrase", () => {
    const text =
      'Voici la suite : {"reply":"Agent créé.","actions":[{"name":"create_agent","args":{"provider":"claude"}}]} Bonne journée.';
    expect(parseReply(text)).toEqual({
      ok: true,
      reply: "Agent créé.",
      actions: [{ name: "create_agent", args: { provider: "claude" } }],
    });
  });

  it("accepte une liste d'actions vide", () => {
    expect(parseReply('{"reply":"Rien à faire.","actions":[]}')).toEqual({
      ok: true,
      reply: "Rien à faire.",
      actions: [],
    });
  });

  it("ignore les fences Markdown autour du JSON", () => {
    const text = '```json\n{"reply":"OK.","actions":[]}\n```';
    expect(parseReply(text)).toEqual({ ok: true, reply: "OK.", actions: [] });
  });

  it("garde l'accolade présente dans une chaîne sans fausser l'extraction", () => {
    const text = '{"reply":"Crée {un} agent \\"vite\\"","actions":[]}';
    expect(parseReply(text)).toEqual({
      ok: true,
      reply: 'Crée {un} agent "vite"',
      actions: [],
    });
  });

  it("ignore les accolades et guillemets échappés dans une chaîne", () => {
    const text = '{"reply":"a } b \\" c {","actions":[]}';
    expect(parseReply(text)).toEqual({
      ok: true,
      reply: 'a } b " c {',
      actions: [],
    });
  });

  it("rejette un objet avec reply mais sans actions", () => {
    expect(parseReply('{"reply":"x"}')).toEqual({
      ok: false,
      error: "parse_error",
    });
  });

  it("retient le dernier objet JSON du texte", () => {
    const text = '{"reply":"Premier.","actions":[]} puis {"reply":"Dernier.","actions":[]}';
    expect(parseReply(text)).toEqual({ ok: true, reply: "Dernier.", actions: [] });
  });

  it("rejette actions qui n'est pas un tableau", () => {
    expect(parseReply('{"reply":"x","actions":{}}')).toEqual({
      ok: false,
      error: "parse_error",
    });
  });

  it("rejette une action sans name", () => {
    expect(parseReply('{"reply":"x","actions":[{"args":{}}]}')).toEqual({
      ok: false,
      error: "parse_error",
    });
  });

  it("rejette une action dont args est absent ou n'est pas un objet", () => {
    const absent = '{"reply":"x","actions":[{"name":"create_agent"}]}';
    const tableau = '{"reply":"x","actions":[{"name":"create_agent","args":[]}]}';
    const nul = '{"reply":"x","actions":[{"name":"create_agent","args":null}]}';
    for (const text of [absent, tableau, nul]) {
      expect(parseReply(text)).toEqual({ ok: false, error: "parse_error" });
    }
  });
});
