#!/usr/bin/env python3
# Сжатие текстур GLB (для игровых ассетов VAST):
#   - dedupe изображений по md5 (экспортёры дублируют);
#   - resize до maxdim (LANCZOS);
#   - baseColor/MR → JPEG q88, normal maps → PNG;
#   - полная пересборка BIN-чанка: не-image bufferViews сохраняют индексы,
#     image-блобы получают новые индексы в конце, images переписываются.
# Использование: python3 tools/compress_glb_textures.py in.glb out.glb [maxdim=1024]
import struct, json, sys, hashlib, io

src, dst = sys.argv[1], sys.argv[2]
maxdim = int(sys.argv[3]) if len(sys.argv) > 3 else 1024
data = open(src, 'rb').read()
magic, ver, total = struct.unpack_from('<III', data, 0)
assert magic == 0x46546C67, 'не glTF'
jlen, jtype = struct.unpack_from('<II', data, 12)
gltf = json.loads(data[20:20 + jlen].decode('utf8'))
binOff = 20 + jlen + ((4 - jlen % 4) % 4)
blen, btype = struct.unpack_from('<II', data, binOff)
binChunk = data[binOff + 8: binOff + 8 + blen]

from PIL import Image

images = gltf.get('images', [])
img_bvis = set(im['bufferView'] for im in images)


def bv_bytes(bvi):
    bv = gltf['bufferViews'][bvi]
    return binChunk[bv.get('byteOffset', 0): bv.get('byteOffset', 0) + bv['byteLength']]


# --- какие images — нормали ---
def image_roles():
    roles = {}
    for mi, m in enumerate(gltf.get('materials', [])):
        pbr = m.get('pbrMetallicRoughness', {})
        pairs = [('base', pbr.get('baseColorTexture')), ('normal', m.get('normalTexture')),
                 ('mr', pbr.get('metallicRoughnessTexture')), ('emissive', m.get('emissiveTexture'))]
        for role, path in pairs:
            if path is None:
                continue
            tex = gltf['textures'][path['index']]
            src_i = tex.get('source')
            if src_i is not None:
                roles[src_i] = role
    return roles


roles = image_roles()

# --- проход 1: уникальные блобы ---
blobs = []          # [{'bytes':..., 'mime':...}]
blob_by_hash = {}   # md5(+роль) -> blob id
img_to_blob = [None] * len(images)
report = []
for i, im in enumerate(images):
    raw = bytes(bv_bytes(im['bufferView']))
    role = roles.get(i, 'base')
    key_src = hashlib.md5(raw).hexdigest()
    key = key_src + ':' + role
    if key in blob_by_hash:
        img_to_blob[i] = blob_by_hash[key]
        report.append((i, im.get('name', ''), 'dedupe→blob#' + str(img_to_blob[i])))
        continue
    img = Image.open(io.BytesIO(raw))
    w0, h0 = img.size
    if max(w0, h0) > maxdim:
        sc = maxdim / max(w0, h0)
        img = img.resize((max(1, round(w0 * sc)), max(1, round(h0 * sc))), Image.LANCZOS)
    if role == 'normal':
        buf = io.BytesIO()
        img.convert('RGB').save(buf, 'PNG', optimize=True)
        out_mime = 'image/png'
    else:
        if img.mode == 'RGBA':
            bg = Image.new('RGB', img.size, (0, 0, 0))
            bg.paste(img, mask=img.split()[3])
            img = bg
        else:
            img = img.convert('RGB')
        buf = io.BytesIO()
        img.save(buf, 'JPEG', quality=88, optimize=True)
        out_mime = 'image/jpeg'
    blob = buf.getvalue()
    blob_by_hash[key] = len(blobs)
    img_to_blob[i] = len(blobs)
    blobs.append({'bytes': blob, 'mime': out_mime})
    report.append((i, im.get('name', ''), f'{w0}x{h0}→{img.size[0]}x{img.size[1]} {out_mime} {len(blob) // 1024}KB'))

# --- проход 2: пересборка BIN ---
# Все старые bufferViews сохраняют свои индексы (accessors ссылаются по индексу!):
#   не-image BV — исходные байты; image BV — сжатый блоб на его месте.
# Дубликаты изображений ссылаются на bufferView первой встреченной копии.
new_bin = bytearray()
new_bvs = []          # итоговый список bufferViews (тот же порядок/индексы)
blob_first_bv = {}    # blob id -> bv index первого вхождения
img_new_bv = [None] * len(images)
for bvi, bv in enumerate(gltf['bufferViews']):
    off = len(new_bin)
    if bvi in img_bvis:
        # какое это изображение (может быть несколько image на один BV — редко)
        owners = [i for i, im in enumerate(images) if im['bufferView'] == bvi]
        blob = blobs[img_to_blob[owners[0]]] if owners else None
        if blob is not None and img_to_blob[owners[0]] in blob_first_bv:
            img_new_bv[owners[0]] = blob_first_bv[img_to_blob[owners[0]]]
            nbv = {'buffer': 0, 'byteOffset': off, 'byteLength': 0}  # пусто: дубликат
        else:
            pad = (4 - off % 4) % 4
            new_bin.extend(b'\x00' * pad)
            new_bin.extend(blob['bytes'])
            nbv = {'buffer': 0, 'byteOffset': off + pad, 'byteLength': len(blob['bytes'])}
            if blob is not None:
                blob_first_bv[img_to_blob[owners[0]]] = len(new_bvs)
                for o in owners:
                    img_new_bv[o] = len(new_bvs)
    else:
        blob = bytes(bv_bytes(bvi))
        pad = (4 - off % 4) % 4
        new_bin.extend(b'\x00' * pad)
        new_bin.extend(blob)
        nbv = dict(bv)
        nbv['byteOffset'] = off + pad
        nbv['byteLength'] = len(blob)
    new_bvs.append(nbv)
for i, im in enumerate(images):
    if img_new_bv[i] is not None:
        im['bufferView'] = img_new_bv[i]
    im['mimeType'] = blobs[img_to_blob[i]]['mime']

gltf['bufferViews'] = new_bvs  # КРИТИЧНО: записать новые offset в JSON

# падding BIN до 4
while len(new_bin) % 4:
    new_bin.extend(b'\x00')

# --- сборка GLB ---
gj = json.dumps(gltf, separators=(',', ':')).encode('utf8')
while len(gj) % 4:
    gj += b' '
head = struct.pack('<III', magic, 2, 0)
body = struct.pack('<II', len(gj), 0x4E4F534A) + gj + struct.pack('<II', len(new_bin), 0x004E4942) + bytes(new_bin)
total = len(head) + len(body)
out = struct.pack('<III', magic, 2, total) + body
open(dst, 'wb').write(out)

old_mb = len(data) / 1048576
new_mb = len(out) / 1048576
print(f'{src} → {dst}: {old_mb:.1f} МБ → {new_mb:.1f} МБ')
for r in report:
    print('  img', r[0], r[1], r[2])
