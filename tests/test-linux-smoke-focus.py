import importlib.util
from pathlib import Path
import unittest

spec=importlib.util.spec_from_file_location('smoke',Path(__file__).resolve().parents[1]/'mobile/tool/linux_package_smoke.py')
smoke=importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)

class Process:
    def poll(self): return None

class FocusTests(unittest.TestCase):
    def exercise(self, focus):
        calls=[]
        def send(*args):
            calls.append(args)
            if args[0]=='getactivewindow': return next(focus)
        def wait(fn,desc,process):
            if not fn(): raise RuntimeError('not active')
        smoke.create_album_with_keyboard('42','Smoke First Album',Process(),send=send,wait=wait,sleep=lambda _:None)
        return calls
    def test_focused_keyboard_order(self):
        calls=self.exercise(iter(['42']*4))
        self.assertEqual([c for c in calls if c[0] in ('key','type')],[
            ('key','--clearmodifiers','ctrl+n'),
            ('type','--clearmodifiers','--delay','25','Smoke First Album'),
            ('key','Return')])
    def test_reject_initial_wrong_window(self):
        with self.assertRaisesRegex(RuntimeError,'not active'):
            self.exercise(iter(['99']))
    def test_reject_focus_loss_before_typing(self):
        with self.assertRaisesRegex(RuntimeError,'lost focus'):
            self.exercise(iter(['42','42','99']))
    def test_reject_focus_loss_before_submit(self):
        with self.assertRaisesRegex(RuntimeError,'lost focus'):
            self.exercise(iter(['42','42','42','99']))

if __name__=='__main__': unittest.main()
