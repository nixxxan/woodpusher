# Lists transient onsets (time, peak dBFS) in an audio file. Used to pick cut points
# in CC0 field recordings. Usage: python -I onsets.py file.mp3
import subprocess, sys, array, math
f = sys.argv[1]
raw = subprocess.run(["ffmpeg","-v","error","-i",f,"-ac","1","-ar","22050","-f","s16le","-"],capture_output=True).stdout
a = array.array("h"); a.frombytes(raw)
sr = 22050; win = 220  # 10ms
env = [max(abs(x) for x in a[i:i+win]) if a[i:i+win] else 0 for i in range(0,len(a),win)]
noise = sorted(env)[len(env)//4] if env else 1
out=[]; last=-99
for i,v in enumerate(env):
    if v > max(noise*6, 1500) and i-last > 15 and (i==0 or v > env[i-1]*2.5):
        pk = max(env[i:i+5]); out.append((i/100, 20*math.log10(pk/32768))); last=i
print(f, "noise", round(20*math.log10(max(noise,1)/32768),1), "n", len(out))
for t,p in out[:60]: print(f"  {t:7.2f}s {p:6.1f}dB")
