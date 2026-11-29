const root = "site";

Bun.serve({
  port: 8080,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    const file = Bun.file(`${root}${path.endsWith("/") ? `${path}index.html` : path}`);
    return (await file.exists()) ? new Response(file) : new Response("404", { status: 404 });
  },
});

console.log("http://localhost:8080");
