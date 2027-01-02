"""Run from this directory with python3 -B -m unittest -v test_location_extract."""
import json
import sqlite3
import struct
import unittest
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from location_extract import main, parts, search_boxes

BOX = [10.1,50.1,10.8,50.8]
RING = [(10.2,50.2),(10.7,50.2),(10.3,50.7),(10.2,50.2)]
HOLE = [(10.3,50.3),(10.4,50.3),(10.4,50.4),(10.3,50.3)]
FAR = [(x+2,y) for x,y in RING]


def wkb(kind, items, order='<'):
    def xy(pts):
        return b''.join(struct.pack(order+'dd',*v) for v in pts)
    data = struct.pack(order+'BII',int(order=='<'),kind,len(items))
    if kind == 2:
        return data+xy(items)
    if kind == 3:
        return data+b''.join(struct.pack(order+'I',len(p))+xy(p) for p in items)
    return data+b''.join(items)


def gp(data):
    return b'GP\0\1'+struct.pack('<i',4326)+data


class Tests(unittest.TestCase):
    def test_components(self):
        hit = search_boxes([BOX])
        poly = wkb(6,[wkb(3,[RING,HOLE],'>'),wkb(3,[FAR])])
        self.assertEqual(list(parts(gp(poly),3,hit)),[RING])
        line = wkb(2,[(10.,50.2),(10.888888899,50.3)],'>')
        self.assertEqual(list(parts(gp(line),2,hit)),[[(10.,50.2),(10.8888889,50.3)]])

    def test_water_preserves_inner_rings_and_separate_components(self):
        blob = gp(wkb(6, [wkb(3,[RING,HOLE]), wkb(3,[FAR])]))
        self.assertEqual(list(parts(blob,3,search_boxes([BOX]),all_rings=True)), [[RING,HOLE]])

    def test_envelope_and_z(self):
        data = b'GP\0\4'+struct.pack('>i6d',4326,10.,11.,50.,51.,0.,6.)
        data += struct.pack('<BII6d',1,1002,2,10.,50.2,6.,11.,50.3,0.)
        self.assertEqual(list(parts(data,2,search_boxes([BOX]))),[[(10.,50.2),(11.,50.3)]])
        self.assertFalse(list(parts(data,2,search_boxes([[0,0,1,1]]))))
        with self.assertRaises(ValueError):
            list(parts(data[:-2],2,search_boxes([BOX])))

    def test_invalid_input_keeps_previous_export(self):
        with TemporaryDirectory(dir=Path(__file__).parent) as tmp:
            root = Path(tmp)
            dbfile,boxes,out = [root/f for f in ('test.gpkg','a.json','out.json')]
            boxes.write_text(json.dumps([BOX]))
            out.write_bytes(b'old')
            with closing(sqlite3.connect(dbfile)) as db:
                db.execute('CREATE TABLE gpkg_geometry_columns (table_name, column_name, srs_id)')
                db.execute("INSERT INTO gpkg_geometry_columns VALUES ('roads','geom',3857)")
                db.commit()
            before = dbfile.read_bytes()
            with self.assertRaises(ValueError):
                main(dbfile,boxes,out)
            self.assertEqual(before,dbfile.read_bytes())
            self.assertEqual(out.read_bytes(),b'old')
            self.assertEqual(set(root.iterdir()),{dbfile,boxes,out})
            with self.assertRaises(ValueError):
                main(dbfile,boxes,dbfile)

    def test_output_rtree_and_scan(self):
        with TemporaryDirectory(dir=Path(__file__).parent) as tmp:
            root = Path(tmp)
            dbfile,boxes,out = [root/f for f in ('test.gpkg','a.json','out.json')]
            boxes.write_text(json.dumps([BOX,BOX]))
            with closing(sqlite3.connect(dbfile)) as db:
                db.execute('CREATE TABLE gpkg_geometry_columns (table_name, column_name, srs_id)')
                line = wkb(5,[wkb(2,[(10.2,50.2),(10.4,50.4)]),wkb(2,[(10.5,50.5),(10.6,50.6)])])
                layers = [('buildings_a','house',wkb(6,[wkb(3,[RING,HOLE])])),('roads','footway',line)]
                for layer,label,data in layers:
                    t = 'gis_osm_'+layer+'_free_1'
                    db.execute('INSERT INTO gpkg_geometry_columns VALUES (?, ?,4326)',(t,'geom'))
                    db.execute(f'CREATE TABLE {t}(fid INTEGER PRIMARY KEY,geom BLOB,osm_id TEXT,fclass TEXT,name TEXT)')
                    db.execute(f'INSERT INTO {t} VALUES(7,?,?,?,?)',(gp(data),"27",label,"omit"))
                db.commit()
                main(dbfile,boxes,out)
                orig = out.read_bytes()
                for layer,_,_ in layers:
                    idx = 'rtree_gis_osm_'+layer+'_free_1_geom'
                    db.execute(f'CREATE VIRTUAL TABLE {idx} USING rtree(id,minx,maxx,miny,maxy)')
                    db.execute(f'INSERT INTO {idx} VALUES(7,10,11,50,51)')
                db.commit()
            main(dbfile,boxes,out)
            self.assertEqual(orig,out.read_bytes())
            self.assertNotIn(b'omit',orig)
            ways = json.loads(orig)['elements']
            self.assertEqual([x['tags'] for x in ways],[{'building':'yes'}]+[{'highway':'footway'}]*2)
            self.assertEqual([len(x['geometry']) for x in ways],[4,2,2])
            self.assertEqual({x['id'] for x in ways},{27})


if __name__ == '__main__':
    unittest.main()
