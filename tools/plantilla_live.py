#!/usr/bin/env python3
"""Rehace js/template.js con piezas de Live 12.3.2 (los sets hechos con 12.4 no se abren en 12.3).
Mantiene lo que live.js espera: tres pistas (0 rack, 1 Sampler, 2 rack), casilla 0 con clip y 5 vacía, sin retornos.
Uso: python3 tools/plantilla_live.py <carpeta con s3.xml s4.xml ps.xml RETURN.xml SEND.xml>  (sampledhead-recursos/ableton-sets)"""
import sys, os, re, gzip, base64, copy
import xml.etree.ElementTree as ET
D = sys.argv[1]; here = os.path.dirname(os.path.abspath(__file__))
rd = lambda n: ET.parse(os.path.join(D, n + '.xml')).getroot()
s3, s4, ps = rd('s3'), rd('s4'), rd('ps')
def empty(e):
    for c in list(e): e.remove(c)
def clean(e):   # sin presets ni procedencias (rutas del ordenador)
    for t in ('LastPresetRef', 'SourceContext'):
        for p in e.iter(t):
            if p.find('Value') is not None: empty(p.find('Value'))
            elif t == 'SourceContext': empty(p)
ls = s4[0]; tr = ls.find('Tracks'); T = list(tr)
simp = copy.deepcopy(next(ps.iter('OriginalSimpler'))); part = copy.deepcopy(next(simp.iter('MultiSamplePart')))
part.find('KeyRange/Max').set('Value', '127')
def man(e, p, v): e.find(p + '/Manual').set('Value', v)
# mismos valores que la plantilla anterior: One-Shot, 3 voces, sin filtro, LFO ni envolvente de tono
simp.find('Globals/PlaybackMode').set('Value', '1'); simp.find('Globals/NumVoices').set('Value', '2'); man(simp, 'Filter/IsOn', 'false'); man(simp, 'Lfo/IsOn', 'false'); man(simp, 'Pitch/Envelope/IsOn', 'false')
man(simp, 'Player/Snap', 'false'); man(simp, 'VolumeAndPan/VolumeVelScale', '0.4499999881'); man(simp, 'VolumeAndPan/OneShotEnvelope/FadeInTime', '0'); man(simp, 'VolumeAndPan/Envelope/ReleaseTime', '1')
rack = copy.deepcopy(next(s3.iter('DrumGroupDevice'))); br = copy.deepcopy(rack.find('Branches')[0])
empty(rack.find('ReturnBranches')); empty(br.find('MixerDevice/SendInfos')); dv = br.find('DeviceChain/MidiToAudioDeviceChain/Devices'); empty(dv); simp.set('Id', '0'); dv.append(simp)
empty(rack.find('Branches')); rack.find('Branches').append(br); rack.find('UserName').set('Value', '')
mv = rack.find('MacroVariations/MacroSnapshots')
if mv is not None: empty(mv)
for i in range(16):
    rack.find('MacroControls.%d/Manual' % i).set('Value', '0'); n = rack.find('MacroDisplayNames.%d' % i)
    if n is not None: n.set('Value', 'Macro %d' % (i + 1))
    c = rack.find('MacroColor.%d' % i)
    if c is not None: c.set('Value', '-1')
smp = copy.deepcopy(next(T[0].iter('MultiSampler'))); smp.find('Player/MultiSampleMap/SampleParts').append(copy.deepcopy(part)); man(smp, 'Filter/IsOn', 'false')
clip = copy.deepcopy(T[0].find('DeviceChain/MainSequencer/ClipSlotList')[0])
def track(dev):
    t = copy.deepcopy(T[1]); d = t.find('DeviceChain/DeviceChain/Devices'); empty(d); d.append(copy.deepcopy(dev)); empty(t.find('DeviceChain/Mixer/Sends'))
    sl = t.find('DeviceChain/MainSequencer/ClipSlotList'); old = list(sl); c = copy.deepcopy(clip); sl.remove(old[0]); sl.insert(0, c); return t
new = [track(rack), track(smp), track(rack)]
for c in list(tr): tr.remove(c)
for i, t in enumerate(new): t.set('Id', str(20 + i)); tr.append(t)
empty(ls.find('SendsPre')); empty(ls.find('Locators/Locators'))
# id del tempo: live.js busca el envolvente con PointeeId 8
ptr = ls.find('MainTrack/DeviceChain/Mixer/Tempo/AutomationTarget').get('Id'); assert ptr == '8', ptr
def dump(e):
    clean(e)
    for x in e.iter():
        if x.text is not None and not x.text.strip(): x.text = None
        x.tail = None
    s = ET.tostring(e, encoding='unicode'); s = re.sub(r'Value="[^"]*(?:[A-Z]:/|/Users/|\.\./)[^"]*"', 'Value=""', s)
    return s
def b64(s): return base64.b64encode(gzip.compress(s.encode(), 9, mtime=0)).decode()
main = dump(s4); ret = rd('RETURN'); snd = rd('SEND')
ref = [t for t in ET.parse(os.path.join(D, 's4.xml')).getroot()[0].find('Tracks') if t.tag == 'ReturnTrack'][0]
empty(ref.find('DeviceChain/DeviceChain/Devices')); ref.set('Id', ret.get('Id')); man(ref, 'DeviceChain/Mixer/Volume', '1'); empty(ref.find('DeviceChain/Mixer/Sends'))
out = os.path.join(here, '..', 'js', 'template.js')
open(out, 'w', encoding='utf8').write("""/* Plantilla de Ableton Live 12.3.2 (tools/plantilla_live.py; se abre también en las versiones posteriores). El conversor clona sus pistas, ramas de Drum Rack, sampler, clips y escenas. */
window.SPL_TEMPLATE_B64 = '%s';

/* Pista de retorno y envío de Live 12.3.2, sin efectos: buses de efectos de la SP. */
window.SPL_RETURN_B64 = '%s';
window.SPL_SEND_B64 = '%s';
""" % (b64(main), b64(dump(ref)), b64(dump(snd))))
print(len(main), os.path.getsize(out), re.findall(r'MinorVersion="[^"]*"|Creator="[^"]*"', main))
