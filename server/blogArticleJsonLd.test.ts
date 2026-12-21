import { describe, expect, it } from "vitest";
import { articleJsonLd, blogMetaOverride, safeJsonLd } from "./blogSeo";

const post = {
  title: "Ayurveda im Alltag",
  excerpt: "Kurz",
  metaTitle: null,
  metaDescription: null,
  featuredImageUrl: "https://cdn.example.com/a.jpg",
  authorName: "Indira",
  publishedAt: Date.UTC(2026, 10, 3, 10, 0, 0),
  updatedAt: new Date(Date.UTC(2026, 10, 4, 10, 0, 0)),
};
const deps = { licensed: async () => true, getPost: async () => post };

describe("datos estructurados Article del blog", () => {
  it("emite Article con URL, idioma, fechas y autor reales", async () => {
    const b = await blogMetaOverride("/blog/ayurveda", "Quantum", deps, { locale: "de", url: "https://x.example/blog/ayurveda" });
    const j = JSON.parse(b!.jsonLd!);
    expect(j["@type"]).toBe("Article");
    expect(j.headline).toBe("Ayurveda im Alltag");
    expect(j.inLanguage).toBe("de");
    expect(j.url).toBe("https://x.example/blog/ayurveda");
    expect(j.datePublished).toBe("2026-11-03T10:00:00.000Z");
    expect(j.dateModified).toBe("2026-11-04T10:00:00.000Z");
    expect(j.author).toEqual({ "@type": "Person", name: "Indira" });
    expect(j.image).toBe("https://cdn.example.com/a.jpg");
  });
  it("no inventa autor ni fechas: sin ellos usa la empresa y omite las fechas", () => {
    const j = JSON.parse(articleJsonLd({ ...post, authorName: null, publishedAt: null, updatedAt: null }, { url: "https://x/y", brand: "Quantum", description: "d" }));
    expect(j.author).toEqual({ "@type": "Organization", name: "Quantum" });
    expect(j.datePublished).toBeUndefined();
    expect(j.dateModified).toBeUndefined();
  });
  it("sin URL no se emite nada, y el listado nunca lleva Article", async () => {
    expect((await blogMetaOverride("/blog/ayurveda", "Q", deps))!.jsonLd).toBeUndefined();
    expect((await blogMetaOverride("/blog", "Q", deps, { url: "https://x/blog" }))!.jsonLd).toBeUndefined();
  });
  it("no se puede cerrar el script desde el título", () => {
    const s = safeJsonLd({ t: "</script><script>alert(1)</script> & x" });
    expect(s).not.toContain("<");
    expect(s).not.toContain(">");
    expect(JSON.parse(s).t).toContain("</script>");
  });
});
