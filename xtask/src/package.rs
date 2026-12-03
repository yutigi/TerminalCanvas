//! Build the desktop packages for the current platform, each with the `tc-hook` sidecar:
//!
//! - Windows: the NSIS installer and a portable zip: the launcher at the top, and the app and its
//!   hook in `versions/<version>/` (see `tc_core::portable`).
//! - macOS: the app bundle, as a disk image for first installs.
//! - Linux: an AppImage and a Debian package.
//!
//! With `--updater`, the Tauri CLI also signs every package the auto-updater installs (the
//! Windows installer and portable zip, a `.app.tar.gz` of the macOS bundle, the AppImage, and the
//! Debian package).
//! That needs `TAURI_SIGNING_PRIVATE_KEY`, plus `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if the key
//! has one. Packages land in `release/`, named as `release` expects them.
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use tc_core::portable::{self, Active};
use zip::write::SimpleFileOptions;

pub const CLI_VERSION: &str = "2.12.4";
pub const PRODUCT: &str = "Terminal Canvas";
const VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Os {
    Windows,
    Mac,
    Linux,
}

/// The targets we ship, and the name each one's packages use for the architecture.
const TARGETS: [(&str, Os, &str); 4] = [
    ("x86_64-pc-windows-msvc", Os::Windows, "x64"),
    ("aarch64-apple-darwin", Os::Mac, "aarch64"),
    ("x86_64-apple-darwin", Os::Mac, "x64"),
    ("x86_64-unknown-linux-gnu", Os::Linux, "amd64"),
];

#[derive(Debug, PartialEq, Eq)]
pub struct Options {
    target: &'static str,
    os: Os,
    arch: &'static str,
    updater: bool,
}

impl Options {
    /// `[--target <triple>] [--updater]`. The default target is this machine's.
    pub fn parse(args: &[String]) -> Result<Options, String> {
        let mut target = host_target();
        let mut updater = false;
        let mut args = args.iter();
        while let Some(arg) = args.next() {
            match arg.as_str() {
                "--target" => target = args.next().map(String::as_str),
                "--updater" => updater = true,
                other => return Err(format!("Unknown package option: {other}")),
            }
        }
        let target = target.ok_or("Pass --target with one of the supported targets.")?;
        let (target, os, arch) = TARGETS.into_iter().find(|(name, ..)| *name == target).ok_or_else(|| {
            let names: Vec<_> = TARGETS.iter().map(|(name, ..)| *name).collect();
            format!("Unsupported target {target}. Supported: {}", names.join(", "))
        })?;
        Ok(Options {
            target,
            os,
            arch,
            updater,
        })
    }

    pub fn windows() -> Options {
        Options::parse(&["--target".into(), TARGETS[0].0.into()]).expect("the Windows target is supported")
    }
}

fn host_target() -> Option<&'static str> {
    if cfg!(all(windows, target_arch = "x86_64")) {
        Some("x86_64-pc-windows-msvc")
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        Some("aarch64-apple-darwin")
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        Some("x86_64-apple-darwin")
    } else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        Some("x86_64-unknown-linux-gnu")
    } else {
        None
    }
}

fn run(root: &Path, command: &mut Command) -> Result<(), String> {
    println!("> {command:?}");
    let status = command.current_dir(root).status().map_err(|error| error.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("Command failed: {status}"))
    }
}

fn target_dir(root: &Path, cargo: &str) -> Result<PathBuf, String> {
    let output = Command::new(cargo)
        .args(["metadata", "--format-version", "1", "--no-deps"])
        .current_dir(root)
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).into_owned());
    }
    let metadata: serde_json::Value = serde_json::from_slice(&output.stdout).map_err(|error| error.to_string())?;
    metadata["target_directory"]
        .as_str()
        .map(PathBuf::from)
        .ok_or("Cargo did not report its target directory.".into())
}

fn copy(source: &Path, target: &Path) -> Result<(), String> {
    std::fs::copy(source, target)
        .map(|_| ())
        .map_err(|error| format!("{} → {}: {error}", source.display(), target.display()))
}

/// Copies a package and, for updater builds, its signature.
fn copy_signed(source: &Path, target: &Path, updater: bool) -> Result<(), String> {
    copy(source, target)?;
    if updater {
        copy(&signature(source), &signature(target))?;
    }
    Ok(())
}

fn signature(package: &Path) -> PathBuf {
    let mut name = package.as_os_str().to_owned();
    name.push(".sig");
    PathBuf::from(name)
}

/// What a package is called in `release/`: `Terminal Canvas_<version>_<arch><suffix>`.
pub fn package_name(version: &str, arch: &str, suffix: &str) -> String {
    format!("{PRODUCT}_{version}_{arch}{suffix}")
}

pub fn package(root: &Path, cargo: &str, options: &Options) -> Result<(), String> {
    let host = match options.os {
        Os::Windows => cfg!(windows),
        Os::Mac => cfg!(target_os = "macos"),
        Os::Linux => cfg!(target_os = "linux"),
    };
    if !host {
        return Err(format!(
            "{} packages must be built on that platform: Windows with the MSVC Build Tools and Windows SDK, macOS with the Xcode Command Line Tools, Linux with Tauri's WebKitGTK packages.",
            options.target
        ));
    }
    if options.updater && std::env::var_os("TAURI_SIGNING_PRIVATE_KEY").is_none() {
        return Err("Updater packages are signed with TAURI_SIGNING_PRIVATE_KEY, which is not set.".into());
    }
    let output = Command::new(cargo)
        .args(["tauri", "--version"])
        .current_dir(root)
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success()
        || String::from_utf8_lossy(&output.stdout).split_whitespace().last() != Some(CLI_VERSION)
    {
        return Err(format!(
            "Install the pinned Tauri 2 CLI: cargo install tauri-cli --version {CLI_VERSION} --locked"
        ));
    }
    super::icons::run(root, true)?;
    let target = target_dir(root, cargo)?;
    let triple = options.target;
    let mut hook_build = Command::new(cargo);
    hook_build.args(["build", "--locked", "-p", "tc-hook", "--release", "--target", triple]);
    if options.os == Os::Windows {
        // The portable zip's launcher is built with the same static runtime.
        hook_build.args(["-p", "tc-launcher", "--config"]).arg(format!(
            "target.{triple}.rustflags=[\"-C\",\"target-feature=+crt-static\"]"
        ));
    }
    run(root, &mut hook_build)?;
    let exe = if options.os == Os::Windows { ".exe" } else { "" };
    let hook = target.join(triple).join(format!("release/tc-hook{exe}"));
    let binaries = root.join("src-tauri/binaries");
    std::fs::create_dir_all(&binaries).map_err(|error| error.to_string())?;
    copy(&hook, &binaries.join(format!("tc-hook-{triple}{exe}")))?;
    // These overlays are deliberately not named tauri.<platform>.conf.json: ordinary cargo
    // run/test must not require an already-built release sidecar. The CLI merges them for
    // packaging only.
    let overlay = match options.os {
        Os::Windows => "src-tauri/bundle.windows.json",
        Os::Mac => "src-tauri/bundle.macos.json",
        Os::Linux => "src-tauri/bundle.linux.json",
    };
    let mut build = Command::new(cargo);
    build
        .args(["tauri", "build", "--target", triple, "--config"])
        .arg(root.join(overlay));
    if options.updater {
        build.args(["--config", r#"{"bundle":{"createUpdaterArtifacts":true}}"#]);
    }
    run(root, build.args(["--", "--locked"]))?;
    let built = target.join(triple).join("release");
    let release = root.join("release");
    std::fs::create_dir_all(&release).map_err(|error| error.to_string())?;
    match options.os {
        Os::Windows => windows(root, cargo, &built, &hook, &release, options),
        Os::Mac => macos(&built, &release, options),
        Os::Linux => linux(&built, &release, options),
    }?;
    println!("Packages are in {}.", release.display());
    Ok(())
}

fn windows(
    root: &Path,
    cargo: &str,
    built: &Path,
    hook: &Path,
    release: &Path,
    options: &Options,
) -> Result<(), String> {
    let launcher = hook.with_file_name("tc-launcher.exe");
    // CI has the MSVC redistributable installed. Inspect the actual shipping
    // binaries so a sidecar cannot silently depend on that developer machine.
    for binary in [built.join("Terminal Canvas.exe"), hook.to_path_buf(), launcher.clone()] {
        run(
            root,
            Command::new("node")
                .args([
                    "-e",
                    "const fs=require('node:fs'); const {imports}=require('./scripts/package-windows-test.cjs'); console.log(JSON.stringify({binary:process.argv[1],imports:imports(fs.readFileSync(process.argv[1]))}));",
                ])
                .arg(binary),
        )?;
    }
    let installer = package_name(VERSION, options.arch, "-setup.exe");
    copy_signed(
        &built.join("bundle/nsis").join(&installer),
        &release.join(&installer),
        options.updater,
    )?;
    // The bundler restores the unpatched binary after building the installer, so the portable
    // app reports no bundle type and finds its portable folder instead.
    let zip = release.join(package_name(VERSION, options.arch, "_portable.zip"));
    let folder = format!("{}/{VERSION}", portable::VERSIONS);
    let files = [
        (portable::APP.to_owned(), launcher),
        (format!("{folder}/{}", portable::APP), built.join("Terminal Canvas.exe")),
        (format!("{folder}/{}", portable::HOOK), hook.to_path_buf()),
    ];
    portable_zip(&zip, VERSION, &files)?;
    if options.updater {
        sign(root, cargo, &zip)?;
    }
    Ok(())
}

/// Writes the portable zip: `versions/active.json` naming `version`, then `files`, which maps
/// entry names to the files to store: the launcher and that version's app and hook.
fn portable_zip(zip: &Path, version: &str, files: &[(String, PathBuf)]) -> Result<(), String> {
    let error = |error: &dyn std::fmt::Display| format!("{}: {error}", zip.display());
    let file = std::fs::File::create(zip).map_err(|e| error(&e))?;
    let mut writer = zip::ZipWriter::new(file);
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .last_modified_time(now());
    let active = serde_json::to_string_pretty(&Active::confirmed(version)).map_err(|e| error(&e))?;
    let mut entries: Vec<(String, Option<Vec<u8>>)> = vec![
        (format!("{}/", portable::VERSIONS), None),
        (
            format!("{}/{}", portable::VERSIONS, portable::ACTIVE),
            Some(format!("{active}\n").into_bytes()),
        ),
        (format!("{}/{version}/", portable::VERSIONS), None),
    ];
    for (name, source) in files {
        let bytes = std::fs::read(source).map_err(|e| format!("{}: {e}", source.display()))?;
        entries.push((name.clone(), Some(bytes)));
    }
    for (name, contents) in entries {
        match contents {
            None => writer.add_directory(name, options),
            Some(bytes) => writer
                .start_file(name, options)
                .and_then(|()| writer.write_all(&bytes).map_err(Into::into)),
        }
        .map_err(|e| error(&e))?;
    }
    writer.finish().map_err(|e| error(&e))?;
    Ok(())
}

/// The current UTC time for zip entries, which store calendar fields without a time zone.
fn now() -> zip::DateTime {
    let seconds = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or(0);
    let (days, time) = ((seconds / 86_400) as i64, seconds % 86_400);
    // The civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let day_of_era = z - era * 146_097;
    let year_of_era = (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_index = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_index + 2) / 5 + 1;
    let month = if month_index < 10 {
        month_index + 3
    } else {
        month_index - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    zip::DateTime::from_date_and_time(
        u16::try_from(year).unwrap_or(1980),
        month as u8,
        day as u8,
        (time / 3600) as u8,
        (time / 60 % 60) as u8,
        (time % 60) as u8,
    )
    .unwrap_or_default()
}

/// Signs a package the bundler didn't make the way the bundler signs its own: with
/// `TAURI_SIGNING_PRIVATE_KEY`, for the version the updater requires (`requireSignedVersion`).
fn sign(root: &Path, cargo: &str, package: &Path) -> Result<(), String> {
    let mut command = Command::new(cargo);
    command
        .args(["tauri", "signer", "sign", "--app-version", VERSION])
        .stdin(Stdio::null());
    if std::env::var_os("TAURI_SIGNING_PRIVATE_KEY_PASSWORD").is_none() {
        // A key without a password; the CLI would otherwise ask for one.
        command.args(["--password", ""]);
    }
    run(root, command.arg(package))?;
    if signature(package).is_file() {
        Ok(())
    } else {
        Err(format!("Signing did not write {}", signature(package).display()))
    }
}

fn macos(built: &Path, release: &Path, options: &Options) -> Result<(), String> {
    let bundle = built.join("bundle/macos").join(format!("{PRODUCT}.app"));
    let hook = bundle.join("Contents/MacOS/tc-hook");
    if !hook.is_file() {
        return Err(format!("The app bundle is missing its hook: {}", hook.display()));
    }
    let image = package_name(VERSION, options.arch, ".dmg");
    copy(&built.join("bundle/dmg").join(&image), &release.join(&image))?;
    if options.updater {
        // The bundler names the archive after the app alone; both architectures need their own.
        let archive = built.join("bundle/macos").join(format!("{PRODUCT}.app.tar.gz"));
        copy_signed(
            &archive,
            &release.join(package_name(VERSION, options.arch, ".app.tar.gz")),
            true,
        )?;
    }
    Ok(())
}

fn linux(built: &Path, release: &Path, options: &Options) -> Result<(), String> {
    for (folder, suffix) in [("appimage", ".AppImage"), ("deb", ".deb")] {
        let name = package_name(VERSION, options.arch, suffix);
        copy_signed(
            &built.join("bundle").join(folder).join(&name),
            &release.join(&name),
            options.updater,
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|arg| (*arg).to_owned()).collect()
    }

    #[test]
    fn the_portable_zip_is_the_folder_layout_an_update_accepts() {
        let folder = std::env::temp_dir().join(format!("tc-package-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        let mut files = Vec::new();
        for (name, contents) in [
            ("Terminal Canvas.exe", "MZ launcher"),
            ("versions/9.9.9/Terminal Canvas.exe", "MZ app"),
            ("versions/9.9.9/tc-hook.exe", "MZ hook"),
        ] {
            let source = folder.join(format!("source-{}", files.len()));
            std::fs::write(&source, contents).unwrap();
            files.push((name.to_owned(), source));
        }
        let zip = folder.join("portable.zip");
        portable_zip(&zip, "9.9.9", &files).unwrap();
        let mut archive = zip::ZipArchive::new(std::fs::File::open(&zip).unwrap()).unwrap();
        let mut names = Vec::new();
        for index in 0..archive.len() {
            let name = archive.by_index(index).unwrap().name().unwrap().into_owned();
            // The app accepts exactly these entries in an update.
            portable::archive_entry(&name, "9.9.9").unwrap();
            names.push(name);
        }
        assert_eq!(
            names,
            [
                "versions/",
                "versions/active.json",
                "versions/9.9.9/",
                "Terminal Canvas.exe",
                "versions/9.9.9/Terminal Canvas.exe",
                "versions/9.9.9/tc-hook.exe",
            ]
        );
        let mut active = String::new();
        std::io::Read::read_to_string(&mut archive.by_name("versions/active.json").unwrap(), &mut active).unwrap();
        let active: Active = serde_json::from_str(&active).unwrap();
        assert_eq!(active, Active::confirmed("9.9.9"));
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn zip_times_are_valid_calendar_dates() {
        let time = now();
        assert!(time.year() >= 2026, "{time:?}");
        assert!((1..=12).contains(&time.month()) && (1..=31).contains(&time.day()));
    }

    #[test]
    fn options_name_a_shipped_target_and_whether_to_sign_for_the_updater() {
        let options = Options::parse(&args(&["--target", "x86_64-apple-darwin", "--updater"])).unwrap();
        assert_eq!((options.os, options.arch, options.updater), (Os::Mac, "x64", true));
        assert_eq!(Options::windows().target, "x86_64-pc-windows-msvc");
        assert!(!Options::windows().updater);
        assert!(Options::parse(&args(&["--target", "aarch64-unknown-linux-gnu"])).is_err());
        assert!(Options::parse(&args(&["--target"])).is_err());
        assert!(Options::parse(&args(&["--sign"])).is_err());
    }

    #[test]
    fn package_names_match_the_bundler_and_the_existing_windows_artifacts() {
        assert_eq!(
            package_name(VERSION, "x64", "-setup.exe"),
            format!("Terminal Canvas_{VERSION}_x64-setup.exe")
        );
        assert_eq!(
            package_name(VERSION, "x64", "_portable.zip"),
            format!("Terminal Canvas_{VERSION}_x64_portable.zip")
        );
        assert_eq!(signature(Path::new("a/b.AppImage")), Path::new("a/b.AppImage.sig"));
    }
}
