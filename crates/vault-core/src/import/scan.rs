//! Source scanning: folders and zips to candidate FIT and Garmin Connect JSON files
//! (task 5.1, design D2, ADR-017).
//!
//! The Rust dialog command chooses the source; this module never opens a dialog.
//!
//! - **Folder:** walked recursively. Files ending in `.fit` (any letter case), and `.json`
//!   files whose names are on the Garmin Connect allowlist ([`super::json_names`]), are
//!   candidates. A JSON candidate's `source_name` is the clean name, never the raw one. Symlinks to files are followed only when their target is inside the
//!   chosen folder; symlinks to folders are never followed (no loops, no escape).
//! - **Zip:** the chosen zip, or a zip found in a folder or in another zip, is extracted
//!   into its own numbered sub-folder of `<cache>/import-<uuid>/`, then walked as a folder.
//!   - Each entry goes through `ZipFile::enclosed_name()`. Entries that point outside
//!     (including rooted names such as `/abs/a.fit`) and symlink entries are skipped and counted ([`Scan::skipped_entries`]).
//!   - Only `.fit`, `.zip` and allowlisted `.json` entries are written. Other entries are
//!     counted but ignored, so account JSON files are never extracted.
//!   - Each written entry goes in its own folder named by its index in the zip, under its
//!     file name only. Two entries never share a path, even when their names differ only
//!     in letter case (macOS volumes ignore case).
//! - **macOS metadata:** AppleDouble files (names starting with `._`) and anything under a
//!   `__MACOSX` folder are ignored, in folders and in zips. They are not unsafe, so they do
//!   not count as skipped entries.
//!   - Limits ([`MAX_ZIP_DEPTH`], [`MAX_ZIP_ENTRIES`], [`MAX_EXTRACT_BYTES`]) apply to the
//!     whole import. Bytes are counted as they are written: the declared size is not trusted.
//!     Past a limit, the scan stops with [`Error::InvalidInput`].
//! - **Damaged entries:** a `.fit` or `.zip` entry the zip reader refuses (encrypted, a
//!   broken local header, a bad checksum or a broken deflate stream) is deleted and listed in
//!   [`Scan::damaged_entries`]. Other entries are never opened, so they cannot stop the scan.
//!   The scan goes on. An error writing the extracted file stops it.
//! - **Cleanup:** [`Scan::finish`], or dropping the [`Scan`], deletes the extraction folder.
//!   A failed scan deletes it before it returns. [`clean_leftover_imports`] runs at launch.

use std::ffi::OsStr;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use uuid::Uuid;
use zip::ZipArchive;
use zip::read::{ZipFile, ZipFileEntry};
use zip::result::ZipError;

use super::json_names::sanitise_json_source_name;
use crate::archive::ArchiveKind;
use crate::{Error, Result};

/// Most zip levels one import opens. The chosen zip is level 1 (design D2).
pub const MAX_ZIP_DEPTH: u32 = 3;
/// Most zip entries one import reads, counted across every zip in it.
pub const MAX_ZIP_ENTRIES: u64 = 50_000;
/// Most bytes one import extracts, counted across every zip in it: 4 GB (4 x 1024^3 bytes).
pub const MAX_EXTRACT_BYTES: u64 = 4 * 1024 * 1024 * 1024;

/// Name prefix of the extraction folders in the cache folder.
const IMPORT_PREFIX: &str = "import-";

/// One FIT or allowlisted JSON file found by a scan.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candidate {
    /// Where to read the file: in the chosen folder, or in the extraction folder.
    pub path: PathBuf,
    /// The file name only, never a full path. For JSON, the clean name with no email or
    /// account ID.
    pub source_name: String,
    /// Size in bytes.
    pub size: u64,
    /// FIT (decoded by the UI) or JSON (parsed in Rust).
    pub kind: ArchiveKind,
}

/// What a scan found. Holds the extraction folder until [`Scan::finish`] or drop.
#[derive(Debug)]
pub struct Scan {
    candidates: Vec<Candidate>,
    skipped_entries: u64,
    damaged_entries: Vec<String>,
    import_dir: Option<ImportDir>,
}

impl Scan {
    /// The FIT files found, in folder order.
    #[must_use]
    pub fn candidates(&self) -> &[Candidate] {
        &self.candidates
    }

    /// Zip entries skipped because they point outside the extraction folder or are
    /// symlinks. The import summary can report them.
    #[must_use]
    pub fn skipped_entries(&self) -> u64 {
        self.skipped_entries
    }

    /// File names of zip entries whose data could not be read (for example a bad
    /// checksum). Nothing of them was kept. The import summary lists them as failed.
    #[must_use]
    pub fn damaged_entries(&self) -> &[String] {
        &self.damaged_entries
    }

    /// Deletes the extraction folder. Call it when the import ends.
    ///
    /// # Errors
    /// [`Error::Io`] when the folder cannot be deleted. [`clean_leftover_imports`] deletes
    /// it at the next launch.
    pub fn finish(mut self) -> Result<()> {
        match self.import_dir.take() {
            Some(dir) => dir.remove(),
            None => Ok(()),
        }
    }
}

/// Finds the FIT files in a chosen folder or `.zip` file.
///
/// # Errors
/// - [`Error::InvalidInput`] when the source is a file that is not a zip, a zip cannot be
///   opened, or a limit is passed. The extraction folder is already deleted.
/// - [`Error::Io`] when a file or folder cannot be read or written.
pub fn scan_source(source: &Path, cache_dir: &Path) -> Result<Scan> {
    scan_with_limits(source, cache_dir, LIMITS)
}

/// Deletes leftover `import-*` folders in the cache folder (run at launch). Leaves
/// everything else alone. Returns how many folders it deleted.
///
/// # Errors
/// [`Error::Io`] when the cache folder cannot be listed or a folder cannot be deleted.
pub fn clean_leftover_imports(cache_dir: &Path) -> Result<usize> {
    let entries = match fs::read_dir(cache_dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(0),
        Err(error) => return Err(error.into()),
    };
    let mut removed = 0;
    for entry in entries {
        let entry = entry?;
        let is_import = entry
            .file_name()
            .to_str()
            .is_some_and(|name| name.starts_with(IMPORT_PREFIX));
        if is_import && entry.file_type()?.is_dir() {
            fs::remove_dir_all(entry.path())?;
            removed += 1;
        }
    }
    Ok(removed)
}

#[derive(Debug, Clone, Copy)]
struct Limits {
    depth: u32,
    entries: u64,
    bytes: u64,
}

const LIMITS: Limits = Limits {
    depth: MAX_ZIP_DEPTH,
    entries: MAX_ZIP_ENTRIES,
    bytes: MAX_EXTRACT_BYTES,
};

fn scan_with_limits(source: &Path, cache_dir: &Path, limits: Limits) -> Result<Scan> {
    let mut scanner = Scanner {
        cache_dir,
        limits,
        import_dir: None,
        folders: 0,
        entries: 0,
        bytes: 0,
        skipped: 0,
        damaged: Vec::new(),
        candidates: Vec::new(),
    };
    if fs::metadata(source)?.is_dir() {
        let root = fs::canonicalize(source)?;
        scanner.walk(&root, &root, 0)?;
    } else if has_extension(source, "zip") {
        scanner.open_zip(source, 1)?;
    } else {
        return Err(Error::InvalidInput(
            "Choose a folder or a .zip file to import.".into(),
        ));
    }
    Ok(Scan {
        candidates: scanner.candidates,
        skipped_entries: scanner.skipped,
        damaged_entries: scanner.damaged,
        import_dir: scanner.import_dir,
    })
}

/// State of one scan. On an error it is dropped, and its [`ImportDir`] with it.
struct Scanner<'a> {
    cache_dir: &'a Path,
    limits: Limits,
    import_dir: Option<ImportDir>,
    /// Extraction sub-folders made so far; the next one is named `folders + 1`.
    folders: u32,
    entries: u64,
    bytes: u64,
    skipped: u64,
    damaged: Vec<String>,
    candidates: Vec<Candidate>,
}

impl Scanner<'_> {
    /// Walks `dir`, whose zips are at level `zip_depth + 1`. Symlinks must stay in `root`.
    fn walk(&mut self, dir: &Path, root: &Path, zip_depth: u32) -> Result<()> {
        let mut entries = fs::read_dir(dir)?.collect::<io::Result<Vec<_>>>()?;
        entries.sort_by_key(fs::DirEntry::file_name);
        for entry in entries {
            if is_apple_double(&entry.file_name()) {
                continue;
            }
            let path = entry.path();
            let file_type = entry.file_type()?;
            if file_type.is_dir() {
                self.walk(&path, root, zip_depth)?;
            } else if file_type.is_file() {
                self.visit_file(&path, zip_depth)?;
            } else if file_type.is_symlink() {
                self.visit_link(&path, root, zip_depth)?;
            }
        }
        Ok(())
    }

    /// Follows a symlink to a file inside `root`. Broken links, links to folders and
    /// links that leave `root` are skipped.
    fn visit_link(&mut self, link: &Path, root: &Path, zip_depth: u32) -> Result<()> {
        let Ok(target) = fs::canonicalize(link) else {
            return Ok(());
        };
        if target.starts_with(root) && fs::metadata(&target)?.is_file() {
            self.visit_file(&target, zip_depth)?;
        }
        Ok(())
    }

    fn visit_file(&mut self, path: &Path, zip_depth: u32) -> Result<()> {
        if let Some((source_name, kind)) = candidate_name(path) {
            self.candidates.push(Candidate {
                path: path.to_path_buf(),
                source_name,
                size: fs::metadata(path)?.len(),
                kind,
            });
        } else if has_extension(path, "zip") {
            self.open_zip(path, zip_depth + 1)?;
        }
        Ok(())
    }

    /// Extracts a zip at level `depth` into a new sub-folder, then walks it.
    fn open_zip(&mut self, zip_path: &Path, depth: u32) -> Result<()> {
        if depth > self.limits.depth {
            return Err(Error::InvalidInput(
                "This zip is nested too deeply. Activity Vault opens zips up to 3 levels \
                 deep. Extract the inner zips and import them instead."
                    .into(),
            ));
        }
        let folder = self.new_folder()?;
        self.extract(zip_path, &folder)?;
        self.walk(&folder, &folder, depth)
    }

    fn new_folder(&mut self) -> Result<PathBuf> {
        let root = match &self.import_dir {
            Some(dir) => dir.path.clone(),
            None => {
                let dir = ImportDir::create(self.cache_dir)?;
                let path = dir.path.clone();
                self.import_dir = Some(dir);
                path
            }
        };
        self.folders += 1;
        let folder = root.join(self.folders.to_string());
        fs::create_dir(&folder)?;
        Ok(folder)
    }

    fn extract(&mut self, zip_path: &Path, folder: &Path) -> Result<()> {
        let mut archive = ZipArchive::new(File::open(zip_path)?).map_err(zip_error)?;
        self.entries = self.entries.saturating_add(archive.len() as u64);
        if self.entries > self.limits.entries {
            return Err(Error::InvalidInput(
                "This import holds more than 50,000 entries in its zips, so it was stopped. \
                 Import the zip in smaller parts."
                    .into(),
            ));
        }
        for index in 0..archive.len() {
            let Some(name) = self.wanted_entry(&archive.by_index_data(index).map_err(zip_error)?)
            else {
                continue;
            };
            // Each entry gets its own folder, so names that differ only in letter case (one
            // file on a macOS volume), repeated names, or a file and a folder with the same
            // name never overwrite each other.
            let dest = folder.join(format!("{index:05}")).join(&name);
            match archive.by_index(index) {
                Ok(mut entry) => self.write_entry(&mut entry, &dest)?,
                // Encrypted, or a broken local header: listed as damaged, the scan goes on.
                Err(_) => self.damaged.push(report_name(&name)),
            }
        }
        Ok(())
    }

    /// The file name to extract an entry under, from the zip's central directory only.
    /// `None` for an entry that is skipped (counted when unsafe) or not a `.fit`, a `.zip`
    /// or an allowlisted `.json`.
    fn wanted_entry(&mut self, entry: &ZipFileEntry<'_>) -> Option<String> {
        let Some(relative) = safe_relative_name(entry) else {
            self.skipped += 1;
            return None;
        };
        let apple_double = relative
            .components()
            .any(|part| is_apple_double(part.as_os_str()));
        if apple_double || entry.is_dir() {
            return None;
        }
        if entry.is_symlink() {
            self.skipped += 1;
            return None;
        }
        let wanted = candidate_name(&relative).is_some() || has_extension(&relative, "zip");
        wanted.then(|| file_name(&relative))
    }

    /// Copies one entry, counting the bytes actually written against the size limit.
    /// An entry whose data cannot be read (for example a bad checksum or a broken deflate
    /// stream) is deleted and listed in `damaged`; the scan goes on.
    fn write_entry(&mut self, entry: &mut ZipFile<'_, File>, dest: &Path) -> Result<()> {
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)?;
        }
        let allowed = self.limits.bytes.saturating_sub(self.bytes);
        let mut out = File::create(dest)?;
        // Read one byte past the allowance, so passing the limit is seen without
        // reading the rest of a large entry.
        let Some(written) = copy_entry(&mut entry.take(allowed.saturating_add(1)), &mut out)?
        else {
            drop(out);
            fs::remove_file(dest)?;
            self.damaged.push(report_name(&file_name(dest)));
            return Ok(());
        };
        self.bytes = self.bytes.saturating_add(written);
        if self.bytes > self.limits.bytes {
            return Err(Error::InvalidInput(
                "This import would extract to more than 4 GB, so it was stopped. \
                 Import the zip in smaller parts."
                    .into(),
            ));
        }
        Ok(())
    }
}

/// Copies `reader` into `out` and returns the bytes written. `Ok(None)` when reading fails:
/// the entry's data is damaged (the zip reader refuses a bad checksum with `InvalidData` and
/// a broken deflate stream with `InvalidInput`). A write error is returned: it stops the scan.
fn copy_entry(reader: &mut impl Read, out: &mut impl Write) -> io::Result<Option<u64>> {
    let mut buffer = [0; 64 * 1024];
    let mut written = 0;
    loop {
        let Ok(read) = reader.read(&mut buffer) else {
            return Ok(None);
        };
        if read == 0 {
            return Ok(Some(written));
        }
        out.write_all(&buffer[..read])?;
        written += read as u64;
    }
}

/// The `import-<uuid>` folder. Deleted on drop unless [`ImportDir::remove`] already did.
#[derive(Debug)]
struct ImportDir {
    path: PathBuf,
    removed: bool,
}

impl ImportDir {
    fn create(cache_dir: &Path) -> Result<Self> {
        fs::create_dir_all(cache_dir)?;
        let path = cache_dir.join(format!("{IMPORT_PREFIX}{}", Uuid::new_v4().hyphenated()));
        fs::create_dir(&path)?;
        let mut dir = Self {
            path,
            removed: false,
        };
        // Canonical, so the symlink check in `walk` compares like with like.
        dir.path = fs::canonicalize(&dir.path)?;
        Ok(dir)
    }

    fn remove(mut self) -> Result<()> {
        self.removed = true;
        fs::remove_dir_all(&self.path)?;
        Ok(())
    }
}

impl Drop for ImportDir {
    fn drop(&mut self) {
        if !self.removed {
            // Best effort: a folder left behind is deleted at the next launch.
            fs::remove_dir_all(&self.path).ok();
        }
    }
}

/// The entry's path inside the extraction folder, or `None` when it points outside.
///
/// `enclosed_name()` refuses `..` escapes but turns a rooted name such as `/abs/a.fit` into
/// `abs/a.fit`. A rooted name points outside, so it is refused too.
fn safe_relative_name(entry: &ZipFileEntry<'_>) -> Option<PathBuf> {
    let name = entry.name().ok()?;
    if name.starts_with(['/', '\\']) {
        return None;
    }
    entry.enclosed_name()
}

/// Any error from the zip reader, including a read error inside it, means the zip
/// cannot be used. Errors writing the extracted files are [`Error::Io`] instead.
fn zip_error(_error: ZipError) -> Error {
    Error::InvalidInput(
        "A zip file could not be opened. It may be damaged, encrypted or use an \
         unsupported compression method."
            .into(),
    )
}

/// True for macOS metadata, not activity data: an AppleDouble file (name starts with `._`)
/// or a `__MACOSX` folder (Finder zips). Ignored, and not counted as skipped entries.
fn is_apple_double(name: &OsStr) -> bool {
    name.to_str()
        .is_some_and(|name| name.starts_with("._") || name == "__MACOSX")
}

/// The name to report and the kind of a candidate file, or `None` for any other file.
fn candidate_name(path: &Path) -> Option<(String, ArchiveKind)> {
    if has_extension(path, "fit") {
        return Some((file_name(path), ArchiveKind::Fit));
    }
    if !has_extension(path, "json") {
        return None;
    }
    sanitise_json_source_name(&file_name(path)).map(|name| (name, ArchiveKind::Json))
}

/// The name a damaged entry is reported under. An allowlisted JSON name loses its email
/// and account number, as a stored file's name does (ADR-017); other names are kept.
fn report_name(name: &str) -> String {
    sanitise_json_source_name(name).unwrap_or_else(|| name.to_owned())
}

fn has_extension(path: &Path, extension: &str) -> bool {
    path.extension()
        .is_some_and(|found| found.eq_ignore_ascii_case(extension))
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

#[cfg(test)]
#[path = "scan_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "scan_json_tests.rs"]
mod json_tests;
