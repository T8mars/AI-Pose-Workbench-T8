"""Load an isolated local test bundle without copying the catalog through CDP."""
import base64
import hashlib
from pathlib import Path
from tempfile import TemporaryDirectory


def load_fixture_script(page, source):
    raw = source if isinstance(source, bytes) else source.encode("utf-8")
    digest = base64.b64encode(hashlib.sha256(raw).digest()).decode("ascii")
    # For local Playwright a real path transfers only a filename via CDP.
    # Remove the temporary input before the application mounts so it never
    # appears among the studio's actual upload controls.
    with TemporaryDirectory(prefix="t8-browser-fixture-") as tmp:
        path = Path(tmp) / "fixture.js"
        path.write_bytes(raw)
        handle = page.evaluate_handle("""() => {
            const input = document.createElement('input')
            input.type = 'file'
            input.hidden = true
            document.body.append(input)
            return input
        }""")
        try:
            handle.as_element().set_input_files(str(path))
            handle.evaluate("""async (input, expected) => {
                const bytes = await input.files[0].arrayBuffer()
                input.value = ''
                input.remove()
                const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
                if (btoa(String.fromCharCode(...digest)) !== expected) throw Error('Fixture transport mismatch')
                const script = document.createElement('script')
                script.textContent = new TextDecoder('utf-8', {fatal: true}).decode(bytes)
                document.body.append(script)
            }""", digest)
        finally:
            handle.dispose()
