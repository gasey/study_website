"""Small process-local cache ONLY for public catalog counts, never learner data."""
import asyncio,copy,time
from collections import OrderedDict
from ..config import settings
class PublicCatalogCache:
    def __init__(self,clock=time.monotonic,limit=96):
        self.clock=clock;self.limit=limit;self.entries=OrderedDict();self.locks={};self.refreshing=set();self.generation=0
    def clear(self):self.generation+=1;self.entries.clear();self.refreshing.clear()
    def _store(self,key,data,ttl,stale_ttl,generation):
        if generation!=self.generation:return
        now=self.clock()
        fresh_until=now+min(ttl,600)
        stale_until=fresh_until+max(0,stale_ttl)
        self.entries[key]=(fresh_until,stale_until,copy.deepcopy(data))
        self.entries.move_to_end(key)
        while len(self.entries)>self.limit:self.entries.popitem(last=False)
    async def _refresh_background(self,key,load,ttl,stale_ttl):
        try:
            lock=self.locks.setdefault(key,asyncio.Lock())
            async with lock:
                generation=self.generation
                data=await load()
                self._store(key,data,ttl,stale_ttl,generation)
        except Exception:
            pass
        finally:
            self.refreshing.discard(key)
    async def get(self,key,load,ttl,stale_ttl=0):
        if ttl<=0:return await load()
        now=self.clock()
        hit=self.entries.get(key)
        if hit:
            fresh_until,stale_until,value=hit
            if fresh_until>now:
                self.entries.move_to_end(key)
                return copy.deepcopy(value)
            if stale_ttl>0 and stale_until>now:
                if key not in self.refreshing:
                    self.refreshing.add(key)
                    asyncio.create_task(self._refresh_background(key,load,ttl,stale_ttl))
                self.entries.move_to_end(key)
                return copy.deepcopy(value)
        lock=self.locks.setdefault(key,asyncio.Lock())
        async with lock:
            now=self.clock()
            hit=self.entries.get(key)
            if hit and hit[0]>now:return copy.deepcopy(hit[2])
            generation=self.generation;data=await load()
            self._store(key,data,ttl,stale_ttl,generation)
            return data
catalog_cache=PublicCatalogCache()
async def public_catalog(key,load):
    ttl=settings.public_catalog_cache_seconds
    return await catalog_cache.get(key,load,ttl,stale_ttl=1800 if ttl>0 else 0)
class InvalidatePublicCatalog:
    def __init__(self,app):self.app=app
    async def __call__(self,scope,receive,send):
        mutating=scope.get('type')=='http' and scope.get('method')not in ('GET','HEAD','OPTIONS') and scope.get('path','').startswith(('/api/admin/','/api/collections'))
        async def outgoing(message):
            if mutating and message['type']=='http.response.start' and message['status']<400:catalog_cache.clear()
            await send(message)
        await self.app(scope,receive,outgoing)
