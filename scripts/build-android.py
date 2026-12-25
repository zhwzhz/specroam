"""Build a local debug-only fixture without Gradle or remote dependencies."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
sdk_file = root / ".local/android-sdk.txt"
sdk_path = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
if not sdk_path and sdk_file.exists():
    sdk_path = sdk_file.read_text(encoding="utf-8-sig").strip()
if not sdk_path:
    raise SystemExit("Set ANDROID_HOME to the Android SDK with platform 34 and build-tools 34.0.0.")
sdk = Path(sdk_path)
tools = sdk / "build-tools" / "34.0.0"
jar = sdk / "platforms" / "android-34" / "android.jar"
src = root / "fixtures" / "android"
out = root / "build"
out.mkdir(exist_ok=True)
key = out / "fixture.jks"

def run(*cmd):
    subprocess.run([str(x) for x in cmd], check=True)

def tool(name):
    suffix = ".exe" if os.name == "nt" else ""
    return tools / (name + suffix)

with tempfile.TemporaryDirectory() as tmp:
    t = Path(tmp)
    run(tool("aapt2"), "link", "-o", t / "base.apk", "--manifest", src / "AndroidManifest.xml", "-I", jar)
    run("javac", "-encoding", "UTF-8", "--release", "8", "-classpath", jar,
        "-d", t, src / "CheckoutActivity.java")
    run("java", "-cp", tools / "lib/d8.jar", "com.android.tools.r8.D8", "--min-api", "26",
        "--lib", jar, "--output", t, *t.rglob("*.class"))
    import zipfile
    with zipfile.ZipFile(t / "base.apk", "a") as z:
        z.write(t / "classes.dex", "classes.dex")
    run(tool("zipalign"), "4", t / "base.apk", t / "aligned.apk")
    if not key.exists():
        run("keytool", "-genkeypair", "-keystore", key, "-storepass", "android", "-keypass", "android",
            "-alias", "fixture", "-dname", "CN=Local SpecRoam Fixture", "-validity", "3650", "-keyalg", "RSA")
    run("java", "-jar", tools / "lib/apksigner.jar", "sign", "--ks", key, "--ks-pass", "pass:android",
        "--out", t / "signed.apk", t / "aligned.apk")
    run("java", "-jar", tools / "lib/apksigner.jar", "verify", t / "signed.apk")
    shutil.copyfile(t / "signed.apk", out / "checkout.apk")
print("Built build/checkout.apk")
