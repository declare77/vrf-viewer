//! Run the extraction natively: `cargo run --release --example native -- match.vrf [out.json]`
fn main() {
    let mut args = std::env::args().skip(1);
    let path = args.next().expect("usage: native <match.vrf> [out.json]");
    let out = args.next().unwrap_or_else(|| "extract.json".to_owned());
    let bytes = std::fs::read(&path).expect("read replay");
    let t = std::time::Instant::now();
    match vrf_wasm::extract(&bytes) {
        Ok(json) => {
            eprintln!("ok: {} bytes of JSON in {:?}", json.len(), t.elapsed());
            std::fs::write(&out, json).expect("write output");
        }
        Err(e) => eprintln!("error: {e}"),
    }
}
