"""Musique originale douce (piano électrique, nappes, carillon), synthétisée."""
import sys, wave, numpy as np
R=44100; D=float(sys.argv[2]) if len(sys.argv)>2 else 68.0; out=np.zeros((int(R*(D+4)),2))
f=lambda m:440*2**((m-69)/12)
def add(sig,t,pan=.5):
    i=int(t*R); n=min(len(sig),len(out)-i)
    out[i:i+n,0]+=sig[:n]*(1-pan); out[i:i+n,1]+=sig[:n]*pan
def keys(m,dur,a):
    t=np.arange(int(R*dur))/R
    s=np.sin(2*np.pi*f(m)*t+.8*np.exp(-t*3)*np.sin(2*np.pi*f(m)*t))
    return a*s*np.minimum(t/.012,1)*np.exp(-t*1.5)*np.minimum((dur-t)/.1,1)
def pad(m,dur,a):
    t=np.arange(int(R*dur))/R
    s=sum(np.sin(2*np.pi*f(m)*d*t) for d in (.997,1,1.003))/3
    return a*s*np.minimum(t/1.2,1)*np.minimum((dur-t)/1.2,1)
chords=[[48,64,67,71,74],[45,64,67,69,72],[41,60,64,69,72],[43,62,65,69,72]]
B=4.0
for k in range(int(D//4)):
    t=k*B; c=chords[k%4]
    add(pad(c[0],B+1,.16),t)
    for j,m in enumerate(c[1:]): add(pad(m,B+1,.045),t,.3+.13*j)
    for j,i in enumerate([1,2,3,4,3,2,4,3]):
        add(keys(c[i]+12,1.8,.09),t+j*.5,.35+.3*(j%2))
    if k>=2: add(keys(c[[4,3,4,2][k%4]]+12,3.5,.08),t+.02,.55)
for m in (48,60,64,67,74): add(pad(m,6,.09),D-4.5)
for j,m in enumerate([72,76,79,84,86]): add(keys(m,4,.12),D-8.7+j*.28,.3+.1*j)
# réverbération douce
for d,g in [(.113,.28),(.197,.2),(.311,.15),(.467,.1)]:
    n=int(d*R); out[n:]+=out[:-n,::-1]*g
out=out[:int(R*D)]
t=np.arange(len(out))/R
out*=(np.minimum(t/1.5,1)*np.minimum((D-t)/3.5,1))[:,None]
out*=.7/np.abs(out).max()
w=wave.open(sys.argv[1],'wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(R)
w.writeframes((out*32767).astype('<i2').tobytes()); w.close()
