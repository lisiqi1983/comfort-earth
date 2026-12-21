// Block projection for the quarterly comfort calculation.
// GridFurl supplies lossless coefficient words. The caller supplies the same
// prediction plan as grid/basis.mjs. One 16 x 16 block, no heap allocation.
typedef unsigned int u32;
typedef unsigned short u16;
enum { BINS = 48, CELLS = 256, N = BINS * CELLS };
u16 order[N], a[N], b[N], c[N], d[N];
float weight[N], penalty[BINS];
u32 events[N];
float literals[N];
double scores[CELLS];
float v[N];

int project(int n, int anchors, int count, int raw, float unit, int thermal) {
  if (n <= 0 || n > N || (thermal && n % BINS) || anchors < 1 || anchors > n ||
      count < 1 || count > n || raw < 0 || raw > count) return 0;
  int pos=0, literal=0;
  unsigned next=events[0]>>16;
  for (int i=0; i<n; i++) {
    float x;
    if (i < anchors) x = i ? v[0] : 0;
    else {
      float l=v[a[i]], r=v[b[i]], t=weight[i];
      if (t<0) x = (9.0f*(l+r) - (v[c[i]]+v[d[i]]))*0.0625f;
      else x = t ? l+t*(r-l) : 0.5f*(l+r);
    }
    if (i==next) {
      int code=(short)events[pos++];
      if (code==-32768) {
        if (literal>=raw) return 0;
        x=literals[literal++];
      } else x += (code>0 ? code : code-1)*unit;
      next=pos<count ? i+1+(events[pos]>>16) : n;
    }
    v[order[i]]=x;
  }
  if (pos!=count || literal!=raw) return 0;
  // The caller reads selected outdoor channels directly from v.
  if (!thermal) return 1;
  for (int j=0; j<n; j+=BINS) {
    double sum=0, prev=0;
    for (int k=0; k<BINS; k++) {
      double x=v[j+k];
      if (x>prev) {
        if (penalty[k]>0) sum+=(x-prev)*penalty[k];
        prev=x;
      }
    }
    double value=prev>.5 ? 100*(1-(sum/prev)/3) : 0;
    scores[j/BINS]=value>0 ? value : 0;
  }
  return 1;
}
