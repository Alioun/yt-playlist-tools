import { execFile } from "node:child_process"
import { once } from "node:events"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { createServer as createProxy } from "node:http"
import { createServer as createSite } from "node:https"
import { connect } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"

/**
 * Serves the synthetic sites to a whole browser through a local proxy, and refuses every other address. Playwright's own request routing
 * misses the first request of a tab that the extension opens, and every request in a private window.
 */
export async function serveWeb(hosts, handle) {
  const folder = await mkdtemp(join(tmpdir(), "installed-web-"))
  const [key, cert] = [join(folder, "key.pem"), join(folder, "cert.pem")]
  // The browsers accept any certificate here, so this one lasts as long as the run.
  await promisify(execFile)("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-keyout", key, "-out", cert])
  const site = createSite({ key: await readFile(key), cert: await readFile(cert) }, async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    // A browser sends a request again when a kept connection closes. Each request gets its own connection, so every count is what the page sent.
    response.setHeader("connection", "close")
    if (request.url === "/favicon.ico") return response.writeHead(404).end()
    const reply = await handle({ url: `https://${request.headers.host}${request.url}`, method: request.method, body: Buffer.concat(chunks).toString(), from: request.headers.referer })
    if (reply === "lost") return request.socket.destroy()
    response.writeHead(reply.status ?? 200, { "content-type": reply.contentType + ";charset=utf-8", "cache-control": "no-store" }).end(reply.body)
  })
  await rm(folder, { recursive: true, force: true })
  site.listen(0, "127.0.0.1")
  await once(site, "listening")

  const open = new Set()
  const proxy = createProxy((request, response) => response.writeHead(502).end())
  proxy.on("connect", (request, socket) => {
    open.add(socket)
    socket.on("close", () => open.delete(socket)).on("error", () => {})
    if (!hosts.some(host => request.url === host + ":443")) return socket.end("HTTP/1.1 502 Refused\r\n\r\n")
    const target = connect(site.address().port, "127.0.0.1", () => {
      socket.write("HTTP/1.1 200 Connected\r\n\r\n")
      socket.pipe(target).pipe(socket)
    })
    target.on("error", () => socket.destroy()).on("close", () => socket.destroy())
    socket.on("close", () => target.destroy())
  })
  proxy.listen(0, "127.0.0.1")
  await once(proxy, "listening")
  return {
    port: proxy.address().port,
    close() {
      for (const socket of open) socket.destroy()
      proxy.close()
      site.close()
    }
  }
}
