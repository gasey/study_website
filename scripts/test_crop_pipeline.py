"""Crop/account regressions using synthetic images and transport; no live writes."""
import importlib.util
import hashlib
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from PIL import Image, ImageDraw
import pymupdf

ROOT=Path(__file__).resolve().parents[1]
def module(name,path):
    spec=importlib.util.spec_from_file_location(name,path)
    result=importlib.util.module_from_spec(spec);spec.loader.exec_module(result)
    return result
crop=module('crop_regression',ROOT/'scripts/tight-crop-diagrams.py')
hub=module('hub_crop_regression',ROOT/'scripts/codex-solver-hub.py')
source_urls=module('source_urls_regression',ROOT/'api/app/source_files.py')


class CropChecks(unittest.TestCase):
    def test_upload_mirrors_verified_bytes_before_publication(self):
        with tempfile.TemporaryDirectory() as directory:
            file=Path(directory)/'crop.png';file.write_bytes(b'synthetic crop')
            sha=hashlib.sha256(file.read_bytes()).hexdigest()
            result=SimpleNamespace(returncode=0,stdout=(sha+'\n').encode(),stderr=b'')
            with patch.object(crop.subprocess,'run',return_value=result)as run:
                self.assertEqual(crop.upload_crop_to_oracle(file),'images/crops/'+sha+'.png')
            command=run.call_args.args[0][-1]
            self.assertIn('/srv/study/papers/figures',command)
            self.assertIn('os.replace',command)
            self.assertEqual(run.call_args.kwargs['input'],b'synthetic crop')

    def test_upload_requires_remote_checksum_confirmation(self):
        with tempfile.TemporaryDirectory() as directory:
            file=Path(directory)/'crop.png';file.write_bytes(b'synthetic crop')
            with patch.object(crop.subprocess,'run',return_value=SimpleNamespace(returncode=0,stdout=b'wrong',stderr=b'')):
                with self.assertRaisesRegex(RuntimeError,'Upload failed'):crop.upload_crop_to_oracle(file)

    def test_crops_and_original_figures_have_public_urls(self):
        name='a'*64+'.png'
        for directory in ('crops','page-renders'):
            self.assertEqual(source_urls.figure_image_url('images/'+directory+'/'+name),'/papers/figures/'+name)
        for path in ('images/crops/../../secret.png','images/crops/no-hash.png','https://example.com/a.png'):
            self.assertIsNone(source_urls.figure_image_url(path))

    def test_cut_source_window_is_rejected(self):
        image=Image.new('RGB',(200,200),'white')
        ImageDraw.Draw(image).line((0,100,180,100),fill='black',width=2)
        _,clipped=crop.grow_to_whitespace(image,(0,80,190,120))
        self.assertTrue(clipped)

    def test_complete_diagram_grows_to_clear_boundaries(self):
        image=Image.new('RGB',(300,300),'white')
        ImageDraw.Draw(image).rectangle((90,90,210,210),outline='black',width=2)
        box,clipped=crop.grow_to_whitespace(image,(100,100,200,200))
        self.assertFalse(clipped)
        self.assertLess(box[0],90);self.assertGreater(box[2],210)

    def test_padding_is_added_even_when_ink_touches_input_edge(self):
        image=Image.new('RGB',(100,80),'black')
        result=crop.trim_whitespace(image,12)
        self.assertEqual(result.size,(124,104))
        self.assertFalse(crop.edge_has_ink(result))
        self.assertEqual(result.getpixel((12,12)),(0,0,0))

    def test_visual_labels_do_not_allow_duplicate_plain_option_rows(self):
        page=SimpleNamespace(get_text=lambda *a,**kw:'(a) 1\n(c) 3')
        self.assertTrue(crop.crop_has_duplicate_text_options(page,None))
        page=SimpleNamespace(get_text=lambda *a,**kw:'(a)\n(b)\n(c)\n(d)')
        self.assertFalse(crop.crop_has_duplicate_text_options(page,None))

    def test_changed_inspected_asset_stops_before_any_upload(self):
        with tempfile.TemporaryDirectory() as directory:
            report=Path(directory);preview=report/'crop.png';preview.write_bytes(b'changed')
            (report/'ready.json').write_text(json.dumps([{'appearance_id':'fixture','preview_path':str(preview),'crop_sha256':'0'*64}]))
            with patch.object(crop,'upload_crop_to_oracle') as upload:
                with self.assertRaisesRegex(ValueError,'changed before publication'):
                    crop.publish_reviewed(report,['fixture'])
                upload.assert_not_called()

    def test_unknown_appearance_stops_before_any_upload(self):
        with tempfile.TemporaryDirectory() as directory:
            report=Path(directory);(report/'ready.json').write_text('[]')
            with patch.object(crop,'upload_crop_to_oracle') as upload:
                with self.assertRaisesRegex(ValueError,'inspected crops'):
                    crop.publish_reviewed(report,['unknown'])
                upload.assert_not_called()

    def test_next_question_bounds_the_candidate(self):
        with pymupdf.open() as document:
            page=document.new_page(width=600,height=800)
            page.insert_text((40,100),'12. Refer to the following figure.')
            page.insert_text((40,400),'13. This is the next unrelated question.')
            _,rect=crop.stage1_window(document,1,12)
            self.assertLess(rect.y1,410)
            self.assertGreater(rect.y1,350)

    def vision(self,result,returncode=0):
        seen={}
        def execute(command,**kwargs):
            seen.update(command=command,env=kwargs['env'])
            if returncode==0:Path(command[command.index('-o')+1]).write_text(json.dumps(result))
            return SimpleNamespace(returncode=returncode,stdout='',stderr='usage limit reached' if returncode else '')
        with patch.object(crop.subprocess,'run',side_effect=execute):
            value=crop.ask_codex_bbox('acct1',Path('/synthetic/preview.jpg'),'Question','')
        return value,seen

    def test_current_account_and_default_model_are_used(self):
        result,seen=self.vision(dict(found=True,kind='diagram',confidence='high',x=.1,y=.1,width=.5,height=.5,note='Figure'))
        self.assertIsNotNone(result)
        self.assertEqual(seen['env']['CODEX_HOME'],str(crop.CODEX_HOMES['acct1']))
        self.assertNotIn('-m',seen['command'])

    def test_nonfinite_and_out_of_range_boxes_are_rejected(self):
        for x,w in [(float('nan'),.5),(-.1,.5),(.8,.5),(False,.5),(.1,0)]:
            result,_=self.vision(dict(found=True,kind='diagram',confidence='high',x=x,y=.1,width=w,height=.5,note='Figure'))
            self.assertIsNone(result)

    def test_uncertain_box_does_not_become_ready(self):
        result,_=self.vision(dict(found=True,kind='diagram',confidence='medium',x=.1,y=.1,width=.5,height=.5,note='Uncertain'))
        self.assertIsNone(result)

    def test_account_failure_stops_instead_of_rotating(self):
        with self.assertRaises(crop.AccountUnavailable):self.vision({},returncode=1)

    def test_hash_mismatch_never_returns_cached_pdf(self):
        with tempfile.TemporaryDirectory() as directory:
            expected='a'*64
            (Path(directory)/(expected+'.pdf')).write_bytes(b'changed cache')
            def execute(command,**kwargs):
                kwargs['stdout'].write(b'changed remote')
                return SimpleNamespace(returncode=0)
            with patch.object(crop,'PDF_CACHE_DIR',Path(directory)),patch.object(crop.subprocess,'run',side_effect=execute):
                with self.assertRaisesRegex(ValueError,'bytes changed'):
                    crop.get_local_pdf('paper','pdfs/source.pdf',expected)


class HubChecks(unittest.TestCase):
    def test_first_account_is_valid_crop_configuration(self):
        with tempfile.TemporaryDirectory() as directory,patch.object(hub,'CROP_CONFIG_PATH',Path(directory)/'cfg.json'):
            result=hub.save_crop_config({'accounts':['acct1'],'scope':'missing','limit':34,'publish':False})
            self.assertEqual(result['accounts'],['acct1'])
            self.assertEqual(hub.crop_config()['accounts'],['acct1'])

    def test_preview_endpoint_does_not_enable_blind_publication(self):
        with self.assertRaisesRegex(ValueError,'inspected crop packet'):
            hub.crop_config({'accounts':['acct1'],'publish':True})

    def test_missing_selected_login_never_uses_other_accounts(self):
        with tempfile.TemporaryDirectory() as directory,patch.object(hub,'STATE_DIR',Path(directory)),patch.object(hub,'CROP_CONFIG_PATH',Path(directory)/'cfg.json'),patch.object(hub,'check_account_status',return_value={'logged_in':False}) as check,patch.object(hub.subprocess,'Popen') as launch:
            hub.crop_diagrams_background({'accounts':['acct1'],'scope':'missing','limit':1,'publish':False})
            self.assertEqual(check.call_count,1)
            self.assertEqual(check.call_args.args[0]['id'],'acct1')
            launch.assert_not_called()
            self.assertEqual(hub.crop_state['status'],'error')


if __name__=='__main__':unittest.main()
