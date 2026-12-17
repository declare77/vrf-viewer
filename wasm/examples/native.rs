fn main() {
    let path = std::env::args().nth(1).expect("path to .vrf");
    let bytes = std::fs::read(path).unwrap();
    let t = std::time::Instant::now();
    match vrf_wasm::extract(&bytes) {
        Ok(json) => { eprintln!("ok {} bytes in {:?}", json.len(), t.elapsed()); std::fs::write("/tmp/vt2/raw.json", json).unwrap(); }
        Err(e) => eprintln!("error: {e}"),
    }
}
