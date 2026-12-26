"""Exercise a running local stack using an empty, disposable database only."""
from pathlib import Path
import io
import os
import subprocess
import tempfile
import httpx
from PIL import Image

photo = Path(__file__).with_name('notebook-output.jpg')
api = httpx.Client(base_url='http://127.0.0.1:5000/api/', timeout=315, trust_env=False)
admin = os.environ['ADMIN_API_KEY']
def get(path, **params):
    return api.get(path,params=params).raise_for_status().json()

def submit(kind, name, data, coords=None):
    mime='image/jpeg' if kind=='image' else 'video/mp4'
    route='report' if kind=='image' else 'report-video'
    r=api.post(route,files={kind:(name,data,mime)},data=coords)
    if r.status_code!=200:
        raise RuntimeError(r.text)
    return r.json()

assert get('health')['ready']
if get('analytics')['totalReports']:
    raise SystemExit('Use a fresh test database. This test creates and removes reports.')
token=api.post('auth/login',json={'apiKey':admin}).raise_for_status().json()['token']
auth={'Authorization':'Bearer '+token}
black=io.BytesIO()
Image.new('RGB',(320,240)).save(black,'JPEG')
assert not submit('image','black.jpg',black.getvalue())['saved']
assert api.post('report',files={'image':('bad.jpg',b'bad','image/jpeg')}).status_code==400
assert api.post('report',files={'image':('road.jpg',photo.read_bytes(),'image/jpeg')},data={'lat':'0'}).status_code==400
gps={'lat':'12.97','lng':'77.59'}
with tempfile.TemporaryDirectory() as tmp:
    def clip(name, raw):
        still=Path(tmp)/'frame.jpg'
        still.write_bytes(raw)
        dest=Path(tmp)/name
        subprocess.run(['ffmpeg','-loglevel','error','-loop','1','-i',str(still),'-frames:v','8',
                        '-r','8','-c:v','libx264','-pix_fmt','yuv420p',str(dest)],check=True)
        return dest.read_bytes()
    assert not submit('video','black.mp4',clip('black.mp4',black.getvalue()))['saved']
    assert get('analytics')['totalReports']==0
    video=submit('video','road.mp4',clip('road.mp4',photo.read_bytes()),gps)
    print('frames, observations, tracks:',video['total_frames_analyzed'],video['total_detections'],video['unique_potholes_count'])
    assert video['total_frames_analyzed']==8 and video['unique_potholes_count']==1 and video['browser_ready']
    playback='http://127.0.0.1:8000'+video['annotated_video_url']
    assert api.get(playback,headers={'Range':'bytes=0-255'}).status_code==206
    output=Path(tmp)/'annotated.mp4'
    output.write_bytes(api.get(playback).raise_for_status().content)
    subprocess.run(['ffmpeg','-v','error','-xerror','-i',str(output),'-f','null','-'],check=True)
unlocated=submit('image','road.jpg',photo.read_bytes())
assert unlocated['pothole']['lat'] is None
print('image:',unlocated['detections'])
first=submit('image','road.jpg',photo.read_bytes(),gps)
assert not first.get('merged')
again=submit('image','road.jpg',photo.read_bytes(),gps)
assert again['merged'] and again['pothole']['reportCount']==2
rid=first['pothole']['_id']
assert get('potholes/'+rid)['imageBoxes']==first['detections']
summary=get('analytics')
print(summary)
assert (summary['totalReports'],summary['locatedReports'],summary['repeatReports'])==(3,2,1)
assert get('potholes',page=1,limit=1,compact=1)['totalPages']==3
assert get('potholes',mediaType='video',page=1)['total']==1
assert get('potholes/nearby',**gps)['count']==2
assert get('potholes/hotspots')['data'][0]['reports']==2
assert len(api.get('potholes/export.csv').text.splitlines())==4
assert api.delete('potholes/'+rid).status_code==401
api.patch('potholes/'+rid,json={'status':'Repaired'},headers=auth).raise_for_status()
assert get('analytics',status='Repaired')['totalReports']==1
for item in (first,video,unlocated):
    api.delete('potholes/'+item['pothole']['_id'],headers=auth).raise_for_status()
assert get('analytics')['totalReports']==0
assert api.get(playback).status_code==404
assert api.get('http://127.0.0.1:5000'+first['imageUrl']).status_code==404
print('Live checks passed. Test reports removed.')
