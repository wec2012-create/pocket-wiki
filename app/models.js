// The AI models on offer. Revisions are pinned so a phone never ends up with mixed files.
const common = ["config.json", "generation_config.json", "preprocessor_config.json", "processor_config.json",
  "tokenizer.json", "tokenizer_config.json", "chat_template.jinja"];
const onnx = ["decoder_model_merged", "embed_tokens", "vision_encoder"]
  .flatMap(n => [`onnx/${n}_q4f16.onnx`, `onnx/${n}_q4f16.onnx_data`]);
export const MODELS = {
  standard: { id: "onnx-community/Qwen3.5-0.8B-ONNX-OPT", rev: "9a4c21d8f724176b0a7edaaed36303044451886e", name: "Standard", maker: "Qwen3.5 0.8B",
    note: "Smarter answers and better with photos", bytes: 665e6, files: [...common, ...onnx] },
  light: { id: "onnx-community/LFM2.5-VL-450M-ONNX", rev: "24e63007ff1aaafbde27c89eb01a0513f4f61482", name: "Light", maker: "LFM2.5-VL 450M",
    note: "Half the size and faster. Use it if Standard closes the app", bytes: 320e6, files: [...common, ...onnx] },
};
