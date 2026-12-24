//! The current Windows PATH. A process keeps the environment it started with, so an app that stays
//! open misses folders that installers add later, and so would every terminal it starts.

/// Adds to `inherited` the folders it lacks from `current`, both `;`-separated Windows paths.
/// Inherited folders keep their order and stay first, so what the app was started with still wins.
pub(crate) fn merge(inherited: &str, current: &str) -> String {
    let normal = |entry: &str| {
        let entry = entry.trim().trim_matches('"').replace('/', "\\").to_lowercase();
        entry.trim_end_matches('\\').to_owned()
    };
    let mut known: Vec<String> = inherited.split(';').map(normal).collect();
    let mut merged = inherited.trim_end_matches(';').to_owned();
    for entry in current.split(';') {
        let name = normal(entry);
        if name.is_empty() || known.contains(&name) {
            continue;
        }
        if !merged.is_empty() {
            merged.push(';');
        }
        merged.push_str(entry.trim());
        known.push(name);
    }
    merged
}

/// The PATH a newly signed-in program would get: the machine and user values from the registry,
/// joined and expanded by Windows. `None` when Windows cannot provide it.
#[cfg(windows)]
#[allow(unsafe_code)]
pub(crate) fn current() -> Option<String> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::Security::{TOKEN_DUPLICATE, TOKEN_QUERY};
    use windows_sys::Win32::System::Environment::{CreateEnvironmentBlock, DestroyEnvironmentBlock};
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    let mut token = std::ptr::null_mut();
    // SAFETY: the current-process pseudo handle is always valid, and `token` receives the result.
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY | TOKEN_DUPLICATE, &raw mut token) } == 0 {
        return None;
    }
    // SAFETY: OpenProcessToken returned a new owned handle, transferred exactly once.
    let token = unsafe { OwnedHandle::from_raw_handle(token) };
    let mut block = std::ptr::null_mut();
    // SAFETY: the token is open and `block` receives the result. Zero leaves out this process's
    // own environment, which is the outdated one.
    if unsafe { CreateEnvironmentBlock(&raw mut block, token.as_raw_handle(), 0) } == 0 {
        return None;
    }
    let mut path = None;
    let mut next = block.cast::<u16>().cast_const();
    loop {
        // SAFETY: the block is a run of NUL-terminated UTF-16 strings ended by an empty one, and
        // `next` is always the start of one of them.
        let variable = unsafe {
            let length = (0..).take_while(|&index| *next.add(index) != 0).count();
            std::slice::from_raw_parts(next, length)
        };
        if variable.is_empty() {
            break;
        }
        if let Ok(variable) = String::from_utf16(variable)
            && let Some((name, value)) = variable.split_once('=')
            && name.eq_ignore_ascii_case("PATH")
        {
            path = Some(value.to_owned());
            break;
        }
        // SAFETY: this string is not the last one, so another follows its terminator.
        next = unsafe { next.add(variable.len() + 1) };
    }
    // SAFETY: CreateEnvironmentBlock allocated the block, and nothing borrows from it any more.
    unsafe { DestroyEnvironmentBlock(block) };
    path
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merge_appends_only_new_folders() {
        assert_eq!(
            merge(
                r"C:\tools;C:\Windows\System32\;C:\a b",
                r#"c:\windows\system32;"C:\A B";C:\New\;;C:/new;C:\last"#
            ),
            r"C:\tools;C:\Windows\System32\;C:\a b;C:\New\;C:\last"
        );
        assert_eq!(merge(r"C:\tools;", r"C:\new"), r"C:\tools;C:\new");
        assert_eq!(merge("", r"C:\new"), r"C:\new");
        assert_eq!(merge(r"C:\tools", ""), r"C:\tools");
    }

    #[cfg(windows)]
    #[test]
    fn current_reads_the_expanded_system_path() {
        let path = current().expect("Windows provides the PATH").to_lowercase();
        assert!(
            path.split(';')
                .any(|entry| entry.trim_end_matches('\\').ends_with(r":\windows\system32")),
            "{path}"
        );
    }
}
