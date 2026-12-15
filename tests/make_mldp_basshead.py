"""Proyecto de Melodee de prueba con una pista de BassHead (tests/basshead_live.py): una pista de kit con un bombo y una
pista de plug-in (PLGT) que toca BassHead (PLUG: ruta en la tarjeta y estado «MCLP» + texto de BassHead), con notas en
A01 (banco A de BassHead) y en A02 (banco C, solo BassHead: el patrón se crea aunque el kit no toque).
Formato de ellic-core (MIT, src/melodee/model/project_file.cpp). Escribe /tmp/mld_test/basshead.zip."""
import struct, os, zipfile, math, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
OUT = "/tmp/mld_test"; os.makedirs(OUT, exist_ok=True)
def sec(tag, body): return tag.encode() + struct.pack('<I', len(body)) + body
def txt(s): b = s.encode(); return bytes([len(b)]) + b
def u8(v): return struct.pack('<B', v)
def u16(v): return struct.pack('<H', v)
def i16(v): return struct.pack('<h', v)
def u32(v): return struct.pack('<I', v)
def wav(frames, freq):
    data = b''.join(struct.pack('<h', int(12000 * math.sin(2 * math.pi * freq * i / 44100))) for i in range(frames))
    chunks = b'fmt ' + u32(16) + u16(1) + u16(1) + u32(44100) + u32(88200) + u16(2) + u16(16) + b'data' + u32(len(data)) + data
    return b'RIFF' + u32(4 + len(chunks)) + b'WAVE' + chunks
def pad(n, sample):
    return u8(n) + u16(sample) + u32(0) + u32(0) + i16(0) + i16(0) + u8(100) + i16(0) + u8(1) + u8(0) + u8(0) + u8(0) + u8(50) + u8(100) + u8(20) + u16(0)
def trak(t, engine, name, pads):
    b = u8(t) + u8(engine) + u16(0) + txt(name) + u8(0)
    b += u8(100) + i16(0) + u8(0) + u8(0) + u8(0) + u8(0) + u8(0) + u8(0) + i16(0) + u8(60)
    b += u8(0) + u8(0) + u8(0)
    b += u8(0) + u8(0) + u8(0) + u8(0) + u8(0)
    b += u8(len(pads)) + b''.join(pads)
    return sec('TRAK', b)
def evnt(t, p, length, evs):
    b = u8(t) + u8(p) + u32(length) + u8(4) + u32(len(evs))
    for e in evs: b += u32(e[0]) + u16(e[1]) + u8(e[2]) + u8(e[3]) + u8(100) + u8(e[4])
    return sec('EVNT', b)
STATE = ("basshead 1\n"
         "b 0 1 0 3 9 2 1 0.55000 0.70000 0.60000 0.45000 0.30000 1 0.40000 0 3 0.50000 0.50000 0.80000 0.45000\n"
         "b 1 3 1 2 9 1 1 0.45000 0.60000 0.40000 0.35000 0.15000 1 0.30000 0 3 0.50000 0.50000 0.80000 0.00000\n"
         "b 2 7 2 1 4 1 1 0.30000 0.70000 0.40000 0.30000 0.35000 0 0.40000 2 2 0.45000 0.40000 0.80000 0.00000\n"
         "b 3 9 3 0 2 1 1 0.45000 0.45000 0.40000 0.35000 0.15000 0 0.35000 0 3 0.50000 0.50000 0.80000 0.00000\n")
F = b'MELODEE1' + sec('PROJ', txt('Bajo BassHead') + u16(880) + u8(50) + u8(0) + u8(0)) + sec('TPQN', u16(96))
F += trak(0, 6, 'Kit', [pad(0, 0)])
F += trak(1, 0, 'Bajo', [])                                    # pista de plug-in: TRAK dice «ninguno»…
for t in range(2, 16): F += trak(t, 0, '', [])
F += sec('PLGT', u8(1) + u8(0))                                # …y PLGT: pista 1, entrada 0
path = b'/media/MPC SAMPLE/Melodee/Plugins/BassHead/BassHead.clap'
st = b'MCLP' + STATE.encode()
F += sec('PLUG', u8(0) + u16(len(path)) + path + u32(len(st)) + st + u32(0) + txt('BassHead') + u8(1) + txt('Moog G-funk'))
F += evnt(0, 0, 384, [(0, 24, 36, 120, 0), (192, 24, 36, 120, 0)])
F += evnt(1, 0, 384, [(0, 90, 36, 110, 0), (96, 48, 38, 100, 0), (192, 90, 36, 110, 0), (288, 48, 40, 100, 8)])   # la 4.ª silenciada
F += evnt(1, 1, 384, [(0, 180, 68, 100, 0), (192, 180, 71, 100, 0)])                                             # A02: banco C
F += sec('SMPL', u8(0) + txt('/media/MPC SAMPLE/Melodee/Projects/Bajo BassHead Samples/kick.wav') + txt('kick') + u8(0) + u8(0))
with zipfile.ZipFile(OUT + '/basshead.zip', 'w') as z:
    z.writestr('Bajo BassHead.mldp', F)
    z.writestr('Bajo BassHead Samples/kick.wav', wav(8820, 60))
open(OUT + '/basshead_state.txt', 'w').write(STATE)
print('ok', len(F))
