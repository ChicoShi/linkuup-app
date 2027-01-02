const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function challenge(base) {
    const listeners = {};
    let destroy, directive;
    const history = [];
    const image = {
        set src(value) { history.push(value); },
        addEventListener(name, callback) { listeners[name]=callback; },
        removeEventListener(name, callback) {
            assert.equal(callback,listeners[name]);
            delete listeners[name];
        }
    };
    const scope = {
        data:{captcha:'old',errors:{captcha:'invalid',login:'keep'}},
        $evalAsync(fn){fn();},
        $on(name,fn){assert.equal(name,'$destroy');destroy=fn;}
    };
    const context = {
        window:{LUP_CONFIG:{server:base}},
        angular:{module:()=>({directive(name,factory){directive=factory();}})}
    };
    vm.runInNewContext(fs.readFileSync(__dirname+'/../js/directives/lup-security-code.js','utf8'),context);
    directive.link(scope,[{querySelector:()=>image}]);
    return {scope,listeners,history,destroy};
}
test('challenge renews once on request, resets only the code, recovers from image failure',()=>{
    for(const suffix of ['','/']) {
        const {scope,listeners,history,destroy}=challenge('/backend'+suffix);
        const first='/backend/index.php?_mo=Captcha&_me=Image&_ajax=1';
        scope.newCode();
        assert.deepEqual(history,[first]);
        listeners.load({type:'load'});
        scope.newCode();scope.newCode();
        assert.deepEqual(history,[first,first+'&new=1&v=1']);
        assert.deepEqual(scope.data,{captcha:'',errors:{login:'keep'}});
        listeners.error({type:'error'});
        assert.equal(scope.codeFailed,true);
        scope.newCode();
        assert.equal(history[2],first+'&new=1&v=2');
        listeners.load({type:'load'});
        assert.equal(scope.codeFailed,false);
        scope.recoverPending=true;scope.newCode();scope.recoverPending=false;
        scope.data.registerPending=true;scope.newCode();
        assert.equal(history.length,3);
        destroy();assert.deepEqual(listeners,{});
    }
});
