"""A local proxy that answers for YouTube with made-up playlists and refuses every other host."""

import json
import ssl
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PAGE = Path(__file__).parents[1] / "live-check/site.html"
ACCOUNT = "synthetic-test-account"
# Stands in for Mozilla's update service.
UPDATES = "updates.test"


class YouTube(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, work, playlists):
        super().__init__(("127.0.0.1", 0), Handler)
        self.playlists = {playlist: [] for playlist in playlists}
        self.jobs, self.adds, self.refused = [], [], []
        self.files = {}
        key, certificate = work / "key.pem", work / "certificate.pem"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost",
                        "-keyout", key, "-out", certificate], check=True, capture_output=True)
        self.tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self.tls.load_cert_chain(certificate, key)

    def __enter__(self):
        threading.Thread(target=self.serve_forever, daemon=True).start()
        return self

    def handle_error(self, request, client_address):
        pass  # Firefox drops connections when a tab closes.

    def answer(self, job, body):
        self.jobs.append(job)
        if job == "account/account_menu":
            return {"accountHeaderRenderer": {"accountName": "Synthetic tester", "channelHandle": "@synthetic-tester"}}
        if job == "playlist/get_add_to_playlist":
            watch_later = {"playlistId": "WL", "title": {"simpleText": "Watch later"}, "privacy": "PRIVATE", "containsSelectedVideos": "NONE"}
            own = [{
                "playlistId": playlist, "title": {"simpleText": f"List {playlist[-1]}"}, "privacy": "PRIVATE",
                "containsSelectedVideos": "ALL" if body["videoIds"][0] in videos else "NONE",
            } for playlist, videos in self.playlists.items()]
            return {"contents": [{"addToPlaylistRenderer": {"playlists": [
                {"playlistAddToOptionRenderer": entry} for entry in [watch_later, *own]]}}]}
        if job == "browse":
            rows = [{"richItemRenderer": {"content": {"lockupViewModel": {
                "contentId": playlist, "contentType": "LOCKUP_CONTENT_TYPE_PLAYLIST",
                "metadata": {"lockupMetadataViewModel": {
                    "title": {"content": f"List {playlist[-1]}"},
                    "menuButton": {"deletePlaylistEndpoint": {"playlistId": playlist}},
                }},
            }}}} for playlist in self.playlists]
            return {"contents": {"twoColumnBrowseResultsRenderer": {"tabs": [
                {"tabRenderer": {"content": {"richGridRenderer": {"contents": rows}}}}]}}}
        if job == "browse/edit_playlist":
            action, = body["actions"]
            video = action["addedVideoId"]
            self.adds.append((body["playlistId"], video))
            self.playlists[body["playlistId"]].append(video)
            return {"status": "STATUS_SUCCEEDED",
                    "playlistEditResults": [{"playlistEditVideoAddedResultData": {"videoId": video, "setVideoId": f"SET{len(self.adds)}"}}]}
        return {"error": {"code": 404}}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def do_CONNECT(self):
        if self.path not in ("www.youtube.com:443", "music.youtube.com:443", UPDATES + ":443"):
            return self.refuse()
        self.send_response(200)
        self.end_headers()
        self.connection = self.server.tls.wrap_socket(self.connection, server_side=True)
        self.rfile, self.wfile = self.connection.makefile("rb"), self.connection.makefile("wb", buffering=0)
        self.close_connection = False

    def refuse(self):
        self.server.refused.append(self.path.split(":")[0])
        self.close_connection = True
        self.send_error(502)

    def do_GET(self):
        if not self.path.startswith("/"):
            return self.refuse()
        if self.headers["Host"] == UPDATES:
            data = self.server.files.get(self.path)
            return self.reply("application/octet-stream", data) if data else self.send_error(404)
        if self.headers.get("Sec-Fetch-Mode") != "navigate":
            return self.send_error(404)
        session = json.dumps({"account": ACCOUNT}).replace('"', '\\"')
        self.reply("text/html", PAGE.read_text().replace("{{session}}", session).encode())

    def do_POST(self):
        if not self.path.startswith("/youtubei/v1/"):
            return self.refuse()
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        answer = self.server.answer(self.path.split("?")[0].removeprefix("/youtubei/v1/"), body)
        self.reply("application/json", json.dumps({"responseContext": {"mainAppWebResponseContext": {"datasyncId": ACCOUNT}}, **answer}).encode())

    def reply(self, kind, data):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
