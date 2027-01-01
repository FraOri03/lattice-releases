fn main() {
    println!("cargo:rerun-if-changed=../vercel.json");
    println!("cargo:rerun-if-env-changed=LATTICE_DESKTOP_BUILD");
    println!("cargo:rerun-if-env-changed=LATTICE_DESKTOP_SITE");
    tauri_build::build()
}
