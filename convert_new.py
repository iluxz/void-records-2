import os, subprocess, struct, sys

TRACKS_DIR = r"D:\Cube\void-records-2\tracks"
OUTPUT_DIR = r"C:\Program Files (x86)\Steam\steamapps\common\Haydee\Sounds\Custom"
AUDIO_EXTS = {'.mp3', '.webm', '.wav', '.mp4'}

# get existing .sound basenames
existing = set()
for f in os.listdir(OUTPUT_DIR):
    if f.endswith('.sound'):
        existing.add(os.path.splitext(f)[0].lower())

# collect unconverted audio files
todo = []
for f in sorted(os.listdir(TRACKS_DIR)):
    full = os.path.join(TRACKS_DIR, f)
    if not os.path.isfile(full):
        continue
    ext = os.path.splitext(f)[1].lower()
    if ext not in AUDIO_EXTS:
        continue
    base = os.path.splitext(f)[0]
    safe = ""
    for c in base:
        if c.isalnum() or c in "-_":
            safe += c
        else:
            safe += "_"
    if safe.lower() in existing:
        continue
    todo.append((f, full, safe))

print(f"Found {len(todo)} unconverted audio files")

def convert_to_wav(src, dst):
    cmd = [
        "ffmpeg", "-y", "-i", src,
        "-ar", "44100", "-ac", "1", "-sample_fmt", "s16",
        "-map_metadata", "-1", "-f", "wav", dst
    ]
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        print(f"  FFMPEG ERROR: {result.stderr[-200:]}")
        return False
    return True

def strip_list_chunk(wav_path):
    data = open(wav_path, "rb").read()
    pos = 12
    chunks = []
    while pos < len(data) - 8:
        chunk_id = data[pos:pos+4]
        chunk_size = struct.unpack("<I", data[pos+4:pos+8])[0]
        chunks.append((pos, chunk_id, chunk_size))
        pos += 8 + chunk_size
        if chunk_size % 2 == 1:
            pos += 1

    fmt_pos, fmt_id, fmt_size = chunks[0]
    data_pos, data_id, data_size = None, None, None
    for pos, cid, csize in chunks:
        if cid == b'data':
            data_pos, data_id, data_size = pos, cid, csize
            break

    if data_id is None:
        print("  No data chunk found!")
        return False

    riff_header = data[:12]
    fmt_chunk = data[fmt_pos:fmt_pos+8+fmt_size]
    data_chunk = data[data_pos:data_pos+8+data_size]

    clean = riff_header + fmt_chunk + data_chunk
    riff_size = len(clean) - 8
    clean = clean[:4] + struct.pack("<I", riff_size) + clean[8:]

    with open(wav_path, "wb") as f:
        f.write(clean)
    return True

def create_sound_file(safe, wav_name, sound_path):
    content = "HD_DATA_TXT 300\r\n\r\nsoundCue\r\n{\r\n"
    content += '\tsound\t"Sounds\\Custom\\' + wav_name + '";\r\n'
    content += "\trange\t512.0;\r\n}\r\n"
    with open(sound_path, "wb") as f:
        f.write(content.encode("ascii"))

for i, (orig_name, src_path, safe) in enumerate(todo):
    wav_name = safe + ".wav"
    sound_name = safe + ".sound"
    wav_path = os.path.join(OUTPUT_DIR, wav_name)
    sound_path = os.path.join(OUTPUT_DIR, sound_name)

    print(f"[{i+1}/{len(todo)}] {orig_name} -> {safe}")

    if not convert_to_wav(src_path, wav_path):
        print(f"  SKIP (conversion failed)")
        continue

    strip_list_chunk(wav_path)
    create_sound_file(safe, wav_name, sound_path)
    print(f"  OK")

print(f"\nDone. {len(todo)} files processed.")
