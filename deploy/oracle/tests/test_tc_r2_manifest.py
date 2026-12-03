"""Tests for deploy/oracle/tc-db/tc-r2-manifest (Python stdlib only). Run: python3 -m unittest discover -s deploy/oracle/tests"""
import datetime, gzip, hashlib, http.server, importlib.machinery, importlib.util, io, json, os, tempfile, threading, unittest
from pathlib import Path

SRC = Path(__file__).resolve().parents[1] / "tc-db" / "tc-r2-manifest"
loader = importlib.machinery.SourceFileLoader("tc_r2_manifest", str(SRC))
spec = importlib.util.spec_from_loader("tc_r2_manifest", loader)
m = importlib.util.module_from_spec(spec)
loader.exec_module(m)

NOW = datetime.datetime(2026, 12, 6, 4, 15, 0, tzinfo=datetime.timezone.utc)
SECRET = "S3CRETACCESSKEYVALUE0123456789abcdef0123456789abcdef01234567"
ACCESS = "ACCESSKEYIDVALUE0123456789abcdef"
KEY1, KEY2, KEY3 = "media/cap1/a/enc", "media/cap2/b/enc", "orphan/zzz"


def xml_page(objs, truncated=False, token=None):
    items = "".join(f"<Contents><Key>{k}</Key><LastModified>2026-12-02T20:35:30.000Z</LastModified><ETag>&quot;{e}&quot;</ETag><Size>{s}</Size></Contents>" for k, s, e in objs)
    nxt = f"<NextContinuationToken>{token}</NextContinuationToken>" if token else ""
    return (f'<?xml version="1.0"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>b</Name>'
            f"<IsTruncated>{'true' if truncated else 'false'}</IsTruncated>{nxt}{items}</ListBucketResult>").encode()


class FakeS3(http.server.BaseHTTPRequestHandler):
    seen = []
    pages = {}

    def do_GET(self):
        FakeS3.seen.append(("GET", self.path, dict(self.headers)))
        q = dict(p.split("=", 1) for p in self.path.split("?", 1)[1].split("&"))
        body = FakeS3.pages[q.get("continuation-token", "")]
        self.send_response(200); self.end_headers(); self.wfile.write(body)

    def do_PUT(self): FakeS3.seen.append(("PUT", self.path, {})); self.send_response(403); self.end_headers()
    do_DELETE = do_POST = do_PUT
    def log_message(self, *a): pass


class Base(unittest.TestCase):
    def setUp(self):
        FakeS3.seen = []
        FakeS3.pages = {"": xml_page([(KEY1, 100, "abc-2"), (KEY3, 5, "d41d8cd98f00b204e9800998ecf8427e")], True, "tok2"),
                        "tok2": xml_page([(KEY2, 200, "def")])}
        self.srv = http.server.HTTPServer(("127.0.0.1", 0), FakeS3)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.endpoint = f"http://127.0.0.1:{self.srv.server_port}"
    def tearDown(self):
        self.srv.shutdown(); self.srv.server_close()


class SigV4(unittest.TestCase):
    def test_matches_the_published_aws_example(self):
        # AWS documentation: "GET Object" example (examplebucket, Range header), signature f0e8bdb8...
        h = m.sigv4_headers("examplebucket.s3.amazonaws.com", "/test.txt", [], "AKIAIOSFODNN7EXAMPLE",
                            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
                            datetime.datetime(2013, 5, 24, tzinfo=datetime.timezone.utc), region="us-east-1",
                            extra_headers={"Range": "bytes=0-9"})
        self.assertTrue(h["authorization"].endswith("Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"))
        self.assertIn("SignedHeaders=host;range;x-amz-content-sha256;x-amz-date", h["authorization"])


class Listing(Base):
    def test_paginates_sorts_strips_etag_quotes_and_only_gets(self):
        objs = m.list_objects(self.endpoint, "b", ACCESS, SECRET, now=lambda: NOW)
        self.assertEqual([o["key"] for o in objs], sorted([KEY1, KEY2, KEY3]))
        self.assertEqual({o["key"]: (o["size"], o["etag"]) for o in objs}[KEY1], (100, "abc-2"))
        self.assertEqual([s[0] for s in FakeS3.seen], ["GET", "GET"])
        self.assertTrue(all("list-type=2" in s[1] for s in FakeS3.seen))
        self.assertIn("continuation-token=tok2", FakeS3.seen[1][1])

    def test_secret_never_sent_and_request_is_signed(self):
        m.list_objects(self.endpoint, "b", ACCESS, SECRET, now=lambda: NOW)
        for _, path, headers in FakeS3.seen:
            blob = path + json.dumps(headers)
            self.assertNotIn(SECRET, blob)
            self.assertIn(f"Credential={ACCESS}/20261206/auto/s3/aws4_request", {k.lower(): v for k, v in headers.items()}["authorization"])

    def test_http_error_becomes_a_clean_failure(self):
        FakeS3.pages = {}
        with self.assertRaises(m.Fail) as c:
            m.list_objects(self.endpoint, "b", ACCESS, SECRET, now=lambda: NOW)
        self.assertEqual(c.exception.code, 3)
        self.assertNotIn(SECRET, str(c.exception))


def row(kind, key, size=-1, status="ready", released=False): return {"kind": kind, "key": key, "size": size, "status": status, "released": released}
def obj(key, size): return {"key": key, "size": size, "lastModified": "t", "etag": "e"}


class Compare(unittest.TestCase):
    def test_all_present(self):
        r = m.compare([row("object", "a", 10)], [obj("a", 10)])
        self.assertEqual((r["missing"], r["unexpected"], r["size_mismatch"]), ([], [], []))

    def test_missing_unexpected_and_size_mismatch(self):
        r = m.compare([row("object", "a", 10), row("object", "b", 10)], [obj("a", 11), obj("z", 1)])
        self.assertEqual(r["missing"], ["b"]); self.assertEqual(r["unexpected"], ["z"]); self.assertEqual(r["size_mismatch"], ["a"])

    def test_unfinished_failed_and_released_records_are_not_expected(self):
        rows = [row("object", "u", 5, "uploading"), row("object", "f", 5, "failed"), row("object", "r", 5, "released", True)]
        self.assertEqual(m.compare(rows, [])["missing"], [])

    def test_referenced_objects_of_any_status_are_not_unexpected(self):
        self.assertEqual(m.compare([row("object", "u", 5, "uploading")], [obj("u", 5)])["unexpected"], [])
        self.assertEqual(m.compare([row("avatar", "av/1")], [obj("av/1", 3)])["unexpected"], [])

    def test_hls_prefix_and_derived_keys(self):
        rows = [row("prefix", "hls/x/"), row("derived", "thumb/x")]
        self.assertEqual(m.compare(rows, [obj("hls/x/seg1", 1), obj("thumb/x", 1)])["missing"], [])
        self.assertEqual(m.compare(rows, [])["missing"], ["hls/x/", "thumb/x"])


class Manifest(unittest.TestCase):
    def test_header_deterministic_and_states_it_is_not_a_media_backup(self):
        listed = [obj("b", 2), obj("a", 1)]
        cmp_ = {"missing": [], "unexpected": [], "size_mismatch": [], "records_checked": 0}
        raw1, header = m.build_manifest("bk", listed, cmp_, NOW)
        raw2, _ = m.build_manifest("bk", list(reversed(listed)), cmp_, NOW)
        self.assertEqual(raw1, raw2)
        lines = gzip.decompress(raw1).decode().splitlines()
        self.assertEqual(json.loads(lines[0])["format"], m.FORMAT)
        self.assertEqual((header["object_count"], header["total_bytes"]), (2, 3))
        self.assertIn("not a backup of media", header["note"])
        self.assertEqual([json.loads(l)["key"] for l in lines[1:3]], ["a", "b"])
        self.assertEqual(json.loads(lines[-1])["type"], "db_comparison")
        body = "\n".join(lines[1:3]) + "\n"
        self.assertEqual(header["listing_sha256"], hashlib.sha256(body.encode()).hexdigest())
        self.assertEqual(set(json.loads(lines[1])), {"key", "size", "lastModified", "etag"})


class Run(Base):
    def setUp(self):
        super().setUp()
        self.d = tempfile.mkdtemp()
        def w(n, t):
            (Path(self.d) / n).write_text(t)
            return str(Path(self.d) / n)
        self.env = {
            "PATH": os.environ.get("PATH", ""), "RCLONE_IMAGE": "rclone/rclone@sha256:" + "0" * 64,
            "TC_R2_ENV": w("r2.env", f"R2_ENDPOINT={self.endpoint}\nR2_BUCKET_MEDIA=b\nR2_ACCESS_KEY_ID={ACCESS}\nR2_SECRET_ACCESS_KEY={SECRET}\n"),
            "TC_B2_ENV": w("b2.env", "B2_KEY_ID=B2KEYIDSECRET1\nB2_APP_KEY=B2APPKEYSECRET9999999999\nB2_BUCKET=tc-db-backups\n"),
            "TC_AGE_RECIPIENT": w("age.txt", "age1" + "q" * 58 + "\n"), "TC_STATE_DIR": os.path.join(self.d, "state"),
        }
        self.calls, self.uploaded = [], {}

    def runner(self, cmd, **kw):
        self.calls.append((cmd, kw))
        class R: returncode = 0; stdout = ""; stderr = ""
        r = R()
        if cmd[0] == "docker" and cmd[1] == "exec":
            r.stdout = f"object\t{KEY1}\t100\tready\tfalse\nobject\t{KEY2}\t200\tready\tfalse\nobject\tmedia/gone\t7\tready\tfalse\n"
        elif cmd[0] == "age":
            Path(cmd[cmd.index("-o") + 1]).write_bytes(b"AGE-ENCRYPTED:" + kw["input"][:0] + b"x" * 40)
        elif cmd[0] == "docker" and "copyto" in cmd:
            self.uploaded["dest"] = cmd[-1]; self.uploaded["env"] = kw["env"]
            self.uploaded["size"] = (Path(self.env["TC_STATE_DIR"]) / cmd[-2].split("/")[-1]).stat().st_size
        elif cmd[0] == "docker" and "lsjson" in cmd:
            r.stdout = json.dumps([{"Size": self.uploaded["size"]}])
        return r

    def go(self, argv):
        out = io.StringIO()
        code = m.run(argv, env=self.env, runner=self.runner, now=lambda: NOW, out=out)
        return code, out.getvalue()

    def test_dry_run_lists_compares_and_writes_nothing(self):
        code, out = self.go(["--dry-run"])
        self.assertEqual(code, 7)  # media/gone is missing
        self.assertIn("missing=1 unexpected=1 size_mismatch=0", out)
        self.assertFalse(os.path.exists(self.env["TC_STATE_DIR"]))
        self.assertFalse(any(c[0][0] in ("age",) or "copyto" in c[0] for c in self.calls))

    def test_database_session_is_read_only_and_nothing_but_get_reaches_r2(self):
        self.go(["--dry-run"])
        dbcmd = next(c[0] for c in self.calls if c[0][1] == "exec")
        self.assertIn("PGOPTIONS=-c default_transaction_read_only=on", dbcmd)
        self.assertEqual({s[0] for s in FakeS3.seen}, {"GET"})
        sql = dbcmd[-1].lower()
        for word in ("insert ", "update ", "delete ", "drop ", "alter ", "truncate "):
            self.assertNotIn(word, sql)

    def test_full_run_encrypts_before_upload_uploads_under_the_prefix_and_verifies(self):
        code, out = self.go([])
        self.assertEqual(code, 7)
        self.assertTrue(self.uploaded["dest"].startswith("B2:tc-db-backups/oracle/r2-manifest/r2-manifest-20261206T041500Z.jsonl.gz.age"))
        order = [c[0][0] if c[0][0] != "docker" else c[0][1] + ":" + ("copyto" if "copyto" in c[0] else "lsjson" if "lsjson" in c[0] else "") for c in self.calls]
        self.assertLess(order.index("age"), order.index("run:copyto"))
        self.assertIn("ok file=r2-manifest-20261206T041500Z.jsonl.gz.age", out)
        self.assertTrue((Path(self.env["TC_STATE_DIR"]) / "r2-manifest-last-success-epoch").exists())
        self.assertEqual(os.listdir(self.env["TC_STATE_DIR"]), ["r2-manifest-last-success-epoch"])  # plaintext/encrypted temp removed
        self.assertEqual({s[0] for s in FakeS3.seen}, {"GET"})

    def test_only_the_encrypted_manifest_is_uploaded_and_secrets_stay_out_of_argv_and_output(self):
        code, out = self.go([])
        for cmd, _ in self.calls:
            blob = " ".join(cmd)
            for s in (SECRET, ACCESS, "B2APPKEYSECRET9999999999", "B2KEYIDSECRET1"):
                self.assertNotIn(s, blob)
        for s in (SECRET, ACCESS, "B2APPKEYSECRET9999999999", KEY1, KEY2, "media/gone", KEY3):
            self.assertNotIn(s, out)
        self.assertEqual(self.uploaded["env"]["RCLONE_CONFIG_B2_KEY"], "B2APPKEYSECRET9999999999")  # passed by environment only

    def test_missing_configuration_fails_before_touching_anything(self):
        os.remove(self.env["TC_B2_ENV"])
        code, out = self.go([])
        self.assertEqual(code, 2)
        self.assertFalse(any("copyto" in c[0] for c in self.calls))

    def test_remote_size_mismatch_fails_and_leaves_no_marker(self):
        orig = self.runner
        def bad(cmd, **kw):
            r = orig(cmd, **kw)
            if cmd[0] == "docker" and "lsjson" in cmd: r.stdout = json.dumps([{"Size": 1}])
            return r
        out = io.StringIO()
        code = m.run([], env=self.env, runner=bad, now=lambda: NOW, out=out)
        self.assertEqual(code, 5)
        self.assertFalse((Path(self.env["TC_STATE_DIR"]) / "r2-manifest-last-success-epoch").exists())

    def test_database_failure_is_reported_without_its_message(self):
        def bad(cmd, **kw):
            class R: returncode = 1; stdout = ""; stderr = "ERROR: secret value here"
            return R()
        out = io.StringIO()
        code = m.run(["--dry-run"], env=self.env, runner=bad, now=lambda: NOW, out=out)
        self.assertEqual(code, 4); self.assertNotIn("secret value", out.getvalue())


if __name__ == "__main__":
    unittest.main()
